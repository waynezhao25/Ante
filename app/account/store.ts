import "server-only";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";

let connection: DatabaseSync | undefined;
export function db() {
  if (connection) return connection;
  const dir = process.env.LOCKEDIN_DATA_DIR || join(process.cwd(), ".lockedin");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(join(dir, "accounts.db"));
  sql.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pacts(id INTEGER PRIMARY KEY, activity TEXT NOT NULL, days INTEGER NOT NULL, frequency TEXT NOT NULL, consequence TEXT NOT NULL, code TEXT UNIQUE NOT NULL, invite TEXT UNIQUE NOT NULL, started INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS members(user INTEGER REFERENCES users(id), pact INTEGER REFERENCES pacts(id), PRIMARY KEY(user,pact));
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
  `);
  connection = sql;
  return sql;
}
export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export async function account() {
  const token = (await cookies()).get("lockedin_session")?.value;
  if (!token) return undefined;
  return db().prepare("SELECT users.id,email FROM sessions JOIN users ON user=users.id WHERE token=? AND expires>?").get(digest(token),Date.now()) as {id:number,email:string} | undefined;
}
export type PactRecord = {id:number,activity:string,days:number,frequency:string,consequence:string,code:string,invite:string,started:number};
export const frequencies = ["Every day","Every other day","Twice a week","Three times a week","Once a week"];
