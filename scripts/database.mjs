import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

const migrationDirectory = new URL("../app/database/migrations/", import.meta.url);

async function inTransaction(client, run) {
  await client.query("BEGIN");
  try {
    const result = await run();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function migratePostgres(client) {
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => /^\d+-[\w-]+\.sql$/.test(name))
    .sort();
  await inTransaction(client, async () => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 41343)");
    await client.query("CREATE TABLE IF NOT EXISTS ante_migrations (name TEXT PRIMARY KEY)");
    const applied = new Set((await client.query("SELECT name FROM ante_migrations")).rows.map(({ name }) => name));
    for (const name of migrations) {
      if (applied.has(name)) continue;
      await client.query(await readFile(new URL(name, migrationDirectory), "utf8"));
      await client.query("INSERT INTO ante_migrations(name) VALUES ($1)", [name]);
    }
  });
}

// Parent tables precede their children. The SQLite user columns become user_id.
const importTables = [
  ["users", "id, email, hash"],
  ["sessions", "token, user_id, expires", 'token, "user" AS user_id, expires'],
  ["pacts", "id, activity, days, frequency, consequence, code, invite, started"],
  ["members", "user_id, pact", '"user" AS user_id, pact'],
  ["attempts", "key, count, until"],
  ["proofs", "id, pact, author, title, problem_number, difficulty, explanation, image, image_type, submitted_at"],
  ["reviews", "proof, reviewer, decision, note, reviewed_at"],
  ["google_accounts", "subject, user_id"],
];

export async function importSQLite(client, sourcePath) {
  const sqlite = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    sqlite.exec("BEGIN");
    const { user_version: version } = sqlite.prepare("PRAGMA user_version").get();
    if (version > 2) throw new Error(`Unsupported SQLite schema version ${version}.`);
    const sourceTables = new Set(sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
      .map(({ name }) => name));
    if (sourceTables.has("proofs") !== sourceTables.has("reviews")) {
      throw new Error("SQLite source must have both proofs and reviews when either exists.");
    }
    const tableNames = importTables.map(([name]) => name);
    const required = tableNames.slice(0, version === 0 ? 5 : version === 1 ? 7 : 8);
    const missing = required.filter((name) => !sourceTables.has(name));
    if (missing.length) throw new Error(`SQLite source is missing tables: ${missing.join(", ")}.`);

    return await inTransaction(client, async () => {
      await client.query(`LOCK TABLE ${tableNames.join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
      const hasRows = tableNames.map((name) => `EXISTS (SELECT 1 FROM ${name})`).join(" OR ");
      const { rows: [target] } = await client.query(`SELECT ${hasRows} AS occupied`);
      if (target.occupied) throw new Error("The PostgreSQL application tables must be empty before importing.");

      let imported = 0;
      for (const [table, columns, sourceColumns = columns] of importTables) {
        if (!sourceTables.has(table)) continue;
        const fields = columns.split(", ");
        const bindings = fields.map((_, index) => `$${index + 1}`).join(", ");
        const select = sqlite.prepare(`SELECT ${sourceColumns} FROM ${table}`);
        select.setReadBigInts(true);
        for (const row of select.iterate()) {
          const values = fields.map((field) => row[field] instanceof Uint8Array ? Buffer.from(row[field]) : row[field]);
          await client.query(`INSERT INTO ${table}(${columns}) VALUES (${bindings})`, values);
          imported += 1;
        }
      }

      // RESTART updates the sequence transactionally along with the imported rows.
      for (const table of ["users", "pacts", "proofs"]) {
        const { rows: [{ maximum }] } = await client.query(`SELECT MAX(id) AS maximum FROM ${table}`);
        const nextId = Math.max(0, maximum ?? 0) + 1;
        await client.query(`ALTER TABLE ${table} ALTER COLUMN id RESTART WITH ${nextId}`);
      }
      return imported;
    });
  } finally {
    sqlite.close();
  }
}

async function main() {
  const [operation, sourcePath, ...extra] = process.argv.slice(2);
  if (extra.length || !(operation === "migrate" && !sourcePath || operation === "import-sqlite" && sourcePath)) {
    throw new Error("Run npm run db:migrate or npm run db:import-sqlite -- /path/to/accounts.db.");
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const client = new Client({ connectionString });
  try {
    await client.connect();
    if (operation === "migrate") {
      await migratePostgres(client);
      console.log("PostgreSQL migrations are up to date.");
    } else {
      const count = await importSQLite(client, sourcePath);
      console.log(`Imported ${count} SQLite rows.`);
    }
  } finally {
    await client.end();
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
