import { pathToFileURL } from "node:url";
import { Client } from "pg";

const migration = "008-proof-review-jobs.sql";
const ledger = "ante_migrations";
const expectedIndexes = {
  proof_review_jobs: ["proof_jobs_unsent", "proof_jobs_leases"],
  proof_analysis_runs: ["proof_runs_one_success", "proof_runs_one_active"],
};

export async function verifyProofSchema(client) {
  const { rows } = await client.query(`
    SELECT tbl.relname AS table_name, idx.relname AS index_name,
           pi.indisvalid AND pi.indisready AND pi.indislive AS index_valid
    FROM pg_catalog.pg_class AS tbl
    JOIN pg_catalog.pg_namespace AS ns ON ns.oid = tbl.relnamespace
    LEFT JOIN pg_catalog.pg_index AS pi ON pi.indrelid = tbl.oid
    LEFT JOIN pg_catalog.pg_class AS idx ON idx.oid = pi.indexrelid
      AND idx.relnamespace = tbl.relnamespace
    WHERE ns.nspname = 'public' AND tbl.relkind IN ('r', 'p')
      AND tbl.relname = ANY ($1::text[])
  `, [[ledger, ...Object.keys(expectedIndexes)]]);

  const issues = [];
  if (rows.some(({ table_name }) => table_name === ledger)) {
    const { rows: [{ applied }] } = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM public.ante_migrations WHERE name COLLATE pg_catalog."C" = $1
      ) AS applied
    `, [migration]);
    if (!applied) issues.push(`Missing migration ${migration} in public.${ledger}.`);
  } else {
    issues.push(`Missing table public.${ledger}.`);
  }

  for (const [table, expected] of Object.entries(expectedIndexes)) {
    const indexes = rows.filter(({ table_name }) => table_name === table);
    if (indexes.length === 0) {
      issues.push(`Missing table public.${table}.`);
      continue;
    }
    for (const name of expected) {
      if (!indexes.some(({ index_name, index_valid }) => index_name === name && index_valid)) {
        issues.push(`Missing or invalid index public.${name} on public.${table}.`);
      }
    }
  }
  return issues;
}

async function main() {
  const connectionString = process.env.ANTE_PREVIEW_DATABASE_URL?.trim() || "";
  const target = URL.parse(connectionString);
  if (!target || !["postgres:", "postgresql:"].includes(target.protocol) || !target.hostname || !target.pathname.slice(1)) {
    console.error("Set ANTE_PREVIEW_DATABASE_URL to a PostgreSQL URL with a host and database name.");
    process.exitCode = 1;
    return;
  }

  const client = new Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  // Client operations reject on connection errors. Suppress the duplicate raw error event.
  client.on("error", () => {});
  let issues;
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    issues = await verifyProofSchema(client);
    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }

  if (issues.length > 0) {
    for (const issue of issues) console.error(issue);
    process.exitCode = 1;
    return;
  }
  console.log(`Verified ${migration} and its proof-review tables and indexes in public.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch {
    console.error("Could not verify the proof schema. Check the Preview database connection and read permissions.");
    process.exitCode = 1;
  }
}
