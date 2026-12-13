import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Pool } from "pg";
import { claimExpiredProofUploads, countExpiredProofUploads } from "../app/database/proof-upload-cleanup.mjs";

const run = promisify(execFile);
const proofKey = /^proofs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

async function createObjectDeleter() {
  const bucket = required("ANTE_PROOF_CLEANUP_BUCKET");
  const region = required("ANTE_PROOF_CLEANUP_REGION");
  const owner = required("ANTE_PROOF_CLEANUP_BUCKET_OWNER");
  const profile = required("ANTE_PROOF_CLEANUP_AWS_PROFILE");
  if (!/^\d{12}$/.test(owner)) throw new Error("Set the AWS account ID that owns the proof bucket.");

  const aws = async (service, operation, ...args) => {
    try {
      const { stdout } = await run("aws", [service, operation, ...args, "--profile", profile,
        "--region", region, "--output", "json", "--no-cli-pager"], {
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true" },
      });
      return stdout.trim() ? JSON.parse(stdout) : {};
    } catch (error) {
      const code = error.stderr?.match(/\(([A-Za-z0-9_]+)\)/)?.[1];
      throw new Error(`AWS ${operation} failed${code ? ` (${code})` : ""}.`);
    }
  };

  const { Account, Arn } = await aws("sts", "get-caller-identity");
  if (Account !== owner || !Arn?.startsWith(`arn:aws:sts::${owner}:assumed-role/ante-preview-proof-cleanup/`)) {
    throw new Error("Assume the dedicated ante-preview-proof-cleanup role in the bucket owner's account.");
  }

  const bucketArgs = ["--bucket", bucket, "--expected-bucket-owner", owner];
  const versioning = await aws("s3api", "get-bucket-versioning", ...bucketArgs);
  if (versioning.Status || versioning.MFADelete) {
    throw new Error("Proof cleanup requires a bucket that has never had versioning enabled.");
  }

  return async (keys) => {
    const { Errors = [] } = await aws("s3api", "delete-objects", ...bucketArgs,
      "--delete", JSON.stringify({ Objects: keys.map((Key) => ({ Key })), Quiet: true }));
    return Errors.length;
  };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.length === 1 && args[0] === "--apply";
  if (args.length && !apply) throw new Error("Run npm run proofs:cleanup with optional -- --apply.");

  const sql = new Pool({
    connectionString: required("ANTE_PROOF_CLEANUP_DATABASE_URL"),
    connectionTimeoutMillis: 5000,
    statement_timeout: 10_000,
  });
  try {
    if (!apply) {
      const count = await countExpiredProofUploads(sql);
      console.log(`Dry run. ${count} expired proof reservations are eligible this pass.`);
      return;
    }

    const deleteObjects = await createObjectDeleter();
    const claims = await claimExpiredProofUploads(sql);
    const keys = claims.map(({ object_key }) => object_key).filter((key) => proofKey.test(key));
    const unexpected = claims.length - keys.length;
    if (unexpected) {
      console.error(`Skipped ${unexpected} reservations with unexpected object keys. Review those records in PostgreSQL.`);
      process.exitCode = 1;
    }
    const failed = keys.length ? await deleteObjects(keys) : 0;
    console.log(`Claimed ${claims.length} expired proof reservations. S3 cleared ${keys.length - failed} object keys.`);
    if (failed) {
      console.error(`S3 could not clear ${failed} keys. These reservations remain eligible for a later pass.`);
      process.exitCode = 1;
    }
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
