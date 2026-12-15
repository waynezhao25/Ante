import "server-only";
import { Pool, type PoolClient } from "pg";

let pool: Pool | undefined;

export function db() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  pool = createDatabasePool(connectionString);
  return pool;
}

export function createDatabasePool(connectionString: string) {
  // Budget 80 clients across 20 active pilot pools. Migrations use a separate direct connection.
  const pool = new Pool({ connectionString, max: 4 });
  pool.on("error", (error) => console.error("Idle PostgreSQL connection failed.", error.message));
  return pool;
}

export async function transaction<T>(run: (client: PoolClient) => Promise<T>, sql = db()): Promise<T> {
  const client = await sql.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
