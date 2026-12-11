"use server";
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { account, digest, frequencies, startSession } from "./store";
import { destination, isInviteToken } from "./navigation";
import { db, transaction } from "../database/postgres";
import { dayKey, TIMEZONE } from "../lib/proofs";
import { addDays } from "../lib/pact-schedule";

const derive = promisify(scrypt);
const field = (data:FormData,key:string) => String(data.get(key) ?? "");
async function limited(key: string, max: number) {
  const now = Date.now();
  const { rows: [attempt] } = await db().query<{ count: number }>(`
    INSERT INTO attempts(key,count,until) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET
      count=CASE WHEN attempts.until<=$3 THEN 1 ELSE attempts.count+1 END,
      until=CASE WHEN attempts.until<=$3 THEN excluded.until ELSE attempts.until END
    RETURNING count
  `, [key, now + 600_000, now]);
  return attempt.count > max;
}
export async function authenticate(data:FormData) {
  const email = field(data,"email").trim().toLowerCase();
  const password = field(data,"password");
  const signin = field(data,"mode")==="signin";
  const fail = (s:string):never => redirect(destination(data,s));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.includes("\0") || email.length>254 || password.length<10 || password.length>128)
    fail("Use a valid email and a password of 10–128 characters.");
  if (await limited("auth:"+digest(email),12)) fail("Too many attempts. Try again in ten minutes.");
  const { rows: [user] } = await db().query<{ id: number; hash: string }>(
    "SELECT id,hash FROM users WHERE email=$1", [email],
  );
  const [storedSalt, storedHash] = signin ? String(user?.hash ?? "").split(":") : [];
  const salt = storedSalt || randomBytes(16).toString("hex");
  const hash = await derive(password,salt,64) as Buffer;
  let userId;
  if (signin) {
    const expected = Buffer.from(storedHash ?? "", "hex");
    if (!user || expected.length !== hash.length || !timingSafeEqual(hash, expected)) fail("Check your email and password.");
    userId = user.id;
  } else {
    const { rows: [added] } = await db().query<{ id: number }>(`
      INSERT INTO users(email,hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING RETURNING id
    `, [email, `${salt}:${hash.toString("hex")}`]);
    if (!added) fail("Unable to create this account. Try signing in.");
    userId = added.id;
  }
  await startSession(userId);
  redirect(destination(data));
}
export async function logout() {
  const jar=await cookies();
  const token = jar.get("lockedin_session")?.value;
  if (token) await db().query("DELETE FROM sessions WHERE token=$1", [digest(token)]);
  jar.delete("lockedin_session");
  redirect("/");
}
export async function createPact(data:FormData) {
  const user=await account();
  if (!user) redirect("/?flow=create");
  const activity=field(data,"activity").trim(), days=Number(field(data,"days")), frequency=field(data,"frequency"), consequence=field(data,"consequence").trim();
  if (!activity || activity.length>80 || activity.includes("\0") || !Number.isInteger(days) || days<1 || days>365 ||
      !frequencies.includes(frequency) || consequence.length>180 || consequence.includes("\0"))
    redirect("/?flow=create&error=Check+your+pact+settings.");
  const requestedZone = field(data, "timeZone").trim() || TIMEZONE;
  let timeZone: string;
  try {
    timeZone = new Intl.DateTimeFormat("en-US", { timeZone: requestedZone }).resolvedOptions().timeZone;
  } catch {
    redirect("/?flow=create&error=Choose+a+valid+timezone.");
  }
  const created = await transaction(async (client) => {
    // ponytail: serialize pact creation while allocating from the fixed four-digit code space.
    await client.query("LOCK TABLE pacts IN SHARE ROW EXCLUSIVE MODE");
    const { rows } = await client.query<{ code: string }>("SELECT code FROM pacts");
    const used = new Set(rows.map(row => row.code));
    const available = Array.from({length:10000},(_,i)=>String(i).padStart(4,"0")).filter(code=>!used.has(code));
    if (!available.length) return false;
    const now = Date.now();
    const firstDay = addDays(dayKey(now, timeZone), 1);
    const { rows: [pact] } = await client.query<{ id: number }>(`
      INSERT INTO pacts(activity,days,frequency,consequence,code,invite,started,time_zone,first_day,tracking_from)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id
    `, [activity, days, frequency, consequence, available[randomInt(available.length)], randomBytes(16).toString("hex"), now, timeZone, firstDay]);
    await client.query("INSERT INTO members(user_id,pact,joined_at) VALUES($1,$2,$3)", [user.id, pact.id, now]);
    return true;
  });
  if (!created) redirect("/?flow=create&error=All+invite+codes+are+in+use.");
  redirect("/");
}
export async function joinPact(data:FormData) {
  const user=await account();
  if (!user) redirect(destination(data));
  if (await limited("join:"+user.id,12)) redirect(destination(data,"Too many attempts. Try again in ten minutes."));
  const token=field(data,"invite"), code=field(data,"code").trim();
  const result = isInviteToken(token)
    ? await db().query<{ id: number }>("SELECT id FROM pacts WHERE invite=$1", [token])
    : !token && /^\d{4}$/.test(code) && await db().query<{ id: number }>("SELECT id FROM pacts WHERE code=$1", [code]);
  if (!result || !result.rows[0]) redirect(destination(data,"No pact found. Check the invite and try again."));
  await db().query("INSERT INTO members(user_id,pact,joined_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [user.id, result.rows[0].id, Date.now()]);
  redirect("/");
}
