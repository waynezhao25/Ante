import { migrate } from "../database/schema";
import "server-only";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cookies } from "next/headers";
import { createHash, randomBytes } from "node:crypto";

let connection: DatabaseSync | undefined;
export function db() {
  if (connection) return connection;
  const dir = process.env.LOCKEDIN_DATA_DIR || join(process.cwd(), ".lockedin");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(join(dir, "accounts.db"));
  try {
    migrate(sql);
  } catch (error) {
    sql.close();
    throw error;
  }
  connection = sql;
  return sql;
}
export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export async function startSession(userId: number) {
  const token = randomBytes(32).toString("hex");
  const ttl = 60 * 60 * 24 * 14;
  db().prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(token), userId, Date.now() + ttl * 1000);
  (await cookies()).set("lockedin_session", token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: ttl,
  });
}
export async function account() {
  const token = (await cookies()).get("lockedin_session")?.value;
  if (!token) return undefined;
  return db().prepare("SELECT users.id,email FROM sessions JOIN users ON user=users.id WHERE token=? AND expires>?").get(digest(token),Date.now()) as {id:number,email:string} | undefined;
}
export type PactRecord = {id:number,activity:string,days:number,frequency:string,consequence:string,code:string,invite:string,started:number};
export const frequencies = ["Every day","Every other day","Twice a week","Three times a week","Once a week"];
