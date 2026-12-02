"use server";
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { account, db, digest, frequencies } from "./store";

const derive = promisify(scrypt);
const field = (data:FormData,key:string) => String(data.get(key) ?? "");
function destination(data:FormData, error?:string) {
  const q = new URLSearchParams();
  const flow = field(data,"flow");
  if (["create","join"].includes(flow)) q.set("flow",flow);
  const invite = field(data,"invite");
  if (/^[a-f0-9]{32}$/.test(invite)) q.set("invite",invite);
  if (error) {
    q.set("error",error);
    if (field(data,"mode")==="signin") q.set("mode","signin");
  }
  return "/?"+q;
}
function limited(key:string,max:number) {
  const until = Date.now()+600000;
  const result = db().prepare(`INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN until<=? THEN 1 ELSE count+1 END, until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING count`).get(key,until,Date.now(),Date.now());
  return Number(result?.count)>max;
}
export async function authenticate(data:FormData) {
  const email = field(data,"email").trim().toLowerCase();
  const password = field(data,"password");
  const signin = field(data,"mode")==="signin";
  const fail = (s:string):never => redirect(destination(data,s));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254 || password.length<10 || password.length>128) fail("Use a valid email and a password of 10–128 characters.");
  if (limited("auth:"+digest(email),12)) fail("Too many attempts. Try again in ten minutes.");
  let user = db().prepare("SELECT id,hash FROM users WHERE email=?").get(email);
  const salt = signin && user ? String(user.hash).split(":")[0] : randomBytes(16).toString("hex");
  const hash = await derive(password,salt,64) as Buffer;
  if (signin) {
    if (!user || !timingSafeEqual(hash,Buffer.from(String(user.hash).split(":")[1],"hex"))) fail("Check your email and password.");
  } else {
    const added = db().prepare("INSERT INTO users(email,hash) VALUES(?,?) ON CONFLICT(email) DO NOTHING RETURNING id").get(email,salt+":"+hash.toString("hex"));
    if (!added) fail("Unable to create this account. Try signing in.");
    user = added;
  }
  const token = randomBytes(32).toString("hex");
  const ttl = 60*60*24*14;
  db().prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(token),Number(user!.id),Date.now()+ttl*1000);
  (await cookies()).set("lockedin_session",token,{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",path:"/",maxAge:ttl});
  redirect(destination(data));
}
export async function logout() {
  const jar=await cookies();
  db().prepare("DELETE FROM sessions WHERE token=?").run(digest(jar.get("lockedin_session")?.value ?? ""));
  jar.delete("lockedin_session");
  redirect("/");
}
export async function createPact(data:FormData) {
  const user=await account();
  if (!user) redirect("/?flow=create");
  const activity=field(data,"activity").trim(), days=Number(field(data,"days")), frequency=field(data,"frequency"), consequence=field(data,"consequence").trim();
  if (!activity || activity.length>80 || !Number.isInteger(days) || days<1 || days>365 || !frequencies.includes(frequency) || consequence.length>180)
    redirect("/?flow=create&error=Check+your+pact+settings.");
  const sql=db();
  sql.exec("BEGIN IMMEDIATE");
  try {
    const used = new Set(sql.prepare("SELECT code FROM pacts").all().map(row=>row.code));
    const available = Array.from({length:10000},(_,i)=>String(i).padStart(4,"0")).filter(code=>!used.has(code));
    if (!available.length) throw new Error("codes exhausted");
    const pact = sql.prepare("INSERT INTO pacts(activity,days,frequency,consequence,code,invite,started) VALUES(?,?,?,?,?,?,?)").run(activity,days,frequency,consequence,available[randomInt(available.length)],randomBytes(16).toString("hex"),Date.now());
    sql.prepare("INSERT INTO members VALUES(?,?)").run(user.id,pact.lastInsertRowid);
    sql.exec("COMMIT");
  } catch (error) {
    sql.exec("ROLLBACK");
    if (error instanceof Error && error.message==="codes exhausted") redirect("/?flow=create&error=All+invite+codes+are+in+use.");
    throw error;
  }
  redirect("/");
}
export async function joinPact(data:FormData) {
  const user=await account();
  if (!user) redirect(destination(data));
  if (limited("join:"+user.id,12)) redirect(destination(data,"Too many attempts. Try again in ten minutes."));
  const token=field(data,"invite"), code=field(data,"code").trim();
  const pact=token ? db().prepare("SELECT id FROM pacts WHERE invite=?").get(token) :
    /^\d{4}$/.test(code) && db().prepare("SELECT id FROM pacts WHERE code=?").get(code);
  if (!pact) redirect(destination(data,"No pact found. Check the invite and try again."));
  db().prepare("INSERT OR IGNORE INTO members VALUES(?,?)").run(user.id,pact.id);
  redirect("/");
}
