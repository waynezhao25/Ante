import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { verifyProofSchema } from "./verify-proof-schema.mjs";

const migration = "008-proof-review-jobs.sql";
const catalog = [
  { table_name: "ante_migrations", index_name: "ante_migrations_pkey", index_valid: true },
  { table_name: "proof_review_jobs", index_name: "proof_jobs_unsent", index_valid: true },
  { table_name: "proof_review_jobs", index_name: "proof_jobs_leases", index_valid: true },
  { table_name: "proof_analysis_runs", index_name: "proof_runs_one_success", index_valid: true },
  { table_name: "proof_analysis_runs", index_name: "proof_runs_one_active", index_valid: true },
];

function fakeDatabase(tables, ledger = []) {
  return {
    async query(sql, [parameter]) {
      assert.match(sql, /^\s*SELECT\b/i);
      if (sql.includes("pg_catalog.pg_class")) {
        return { rows: tables.filter(({ table_name }) => parameter.includes(table_name)) };
      }
      assert.match(sql, /FROM public\.ante_migrations\b/);
      assert.ok(tables.some(({ table_name }) => table_name === "ante_migrations"));
      return { rows: [{ applied: ledger.includes(parameter) }] };
    },
  };
}

test("accepts migration 008 with both tables and all four indexes", async () => {
  assert.deepEqual(await verifyProofSchema(fakeDatabase(catalog, [migration])), []);
});

test("reports a missing public schema without querying the absent ledger", async () => {
  const issues = await verifyProofSchema(fakeDatabase([]));
  assert.equal(issues.length, 3);
  assert.match(issues[0], /public\.ante_migrations/);
  assert.match(issues[1], /public\.proof_review_jobs/);
  assert.match(issues[2], /public\.proof_analysis_runs/);
});

test("requires the exact migration filename in the ledger", async () => {
  const issues = await verifyProofSchema(fakeDatabase(catalog, ["008-proof-review-jobs.sql.bak"]));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /008-proof-review-jobs\.sql/);
});

test("reports missing, invalid, and misattached indexes after a partial migration", async () => {
  const partial = [
    catalog[0],
    catalog[1],
    { ...catalog[2], index_valid: false },
    { ...catalog[3], table_name: "proof_review_jobs" },
    { table_name: "proof_analysis_runs", index_name: null, index_valid: null },
  ];
  const issues = await verifyProofSchema(fakeDatabase(partial, [migration]));
  assert.equal(issues.length, 3);
  assert.match(issues[0], /proof_jobs_leases/);
  assert.match(issues[1], /proof_runs_one_success/);
  assert.match(issues[2], /proof_runs_one_active/);
});

const cli = fileURLToPath(new URL("./verify-proof-schema.mjs", import.meta.url));

test("CLI requires the explicit Preview variable even if other database URLs are set", () => {
  const databaseUrl = "postgresql://user:unused-secret@127.0.0.1:1/other";
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli], {
    encoding: "utf8",
    timeout: 5000,
    env: { DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl },
  });
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /ANTE_PREVIEW_DATABASE_URL/);
  assert.doesNotMatch(stderr, /unused-secret/);
});

test("CLI rejects URLs with an implicit database without printing credentials", () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli], {
    encoding: "utf8",
    timeout: 5000,
    env: { ANTE_PREVIEW_DATABASE_URL: "postgresql://private-user:private-secret@127.0.0.1:1/" },
  });
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /ANTE_PREVIEW_DATABASE_URL/);
  assert.doesNotMatch(stderr, /private-user|private-secret/);
});
