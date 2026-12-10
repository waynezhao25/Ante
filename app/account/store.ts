import "server-only";
import { cookies } from "next/headers";
import { createHash, randomBytes } from "node:crypto";
import { db } from "../database/postgres";

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function parseRecordId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return undefined;
  const id = Number(value);
  return id <= 2_147_483_647 ? id : undefined;
}
export async function startSession(userId: number) {
  const token = randomBytes(32).toString("hex");
  const ttl = 60 * 60 * 24 * 14;
  await db().query("INSERT INTO sessions(token,user_id,expires) VALUES($1,$2,$3)", [
    digest(token), userId, Date.now() + ttl * 1000,
  ]);
  (await cookies()).set("lockedin_session", token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: ttl,
  });
}
export async function account() {
  const token = (await cookies()).get("lockedin_session")?.value;
  if (!token) return undefined;
  const { rows } = await db().query<{ id: number; email: string }>(`
    SELECT users.id, email FROM sessions JOIN users ON sessions.user_id=users.id
    WHERE token=$1 AND expires>$2
  `, [digest(token), Date.now()]);
  return rows[0];
}
export type PactRecord = {id:number,activity:string,days:number,frequency:string,consequence:string,code:string,invite:string};
export const frequencies = ["Every day","Every other day","Twice a week","Three times a week","Once a week"];
