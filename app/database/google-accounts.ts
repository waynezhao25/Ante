import type { DatabaseSync } from "node:sqlite";

type GoogleIdentity = { subject: string; email: string };
type Result = { userId: number } | { error: string };

export function resolveGoogleAccount(
  sql: DatabaseSync,
  identity: GoogleIdentity,
  linkUserId: number | null,
): Result {
  const email = identity.email.trim().toLowerCase();
  sql.exec("BEGIN IMMEDIATE");
  try {
    const result = findOrLinkAccount(sql, identity.subject, email, linkUserId);
    sql.exec("COMMIT");
    return result;
  } catch (error) {
    sql.exec("ROLLBACK");
    throw error;
  }
}

function findOrLinkAccount(
  sql: DatabaseSync, subject: string, email: string, linkUserId: number | null,
): Result {
  const google = sql.prepare("SELECT user_id FROM google_accounts WHERE subject=?").get(subject);
  if (google) {
    const userId = Number(google.user_id);
    return linkUserId === null || linkUserId === userId
      ? { userId }
      : { error: "This Google account is already linked to another Locked In account." };
  }

  const existing = sql.prepare("SELECT id FROM users WHERE email=?").get(email);
  if (linkUserId !== null) {
    if (existing?.id !== linkUserId)
      return { error: "Choose the Google account that uses your Locked In email address." };
    const linked = sql.prepare("INSERT INTO google_accounts VALUES(?,?) ON CONFLICT(user_id) DO NOTHING")
      .run(subject, linkUserId);
    return linked.changes
      ? { userId: linkUserId }
      : { error: "Your Locked In account already has a Google account linked." };
  }

  if (existing) return { error: "Sign in with your password first, then choose Link Google account." };
  // Google-only accounts use an empty password hash so password login always fails.
  const { lastInsertRowid } = sql.prepare("INSERT INTO users(email,hash) VALUES(?, '')").run(email);
  sql.prepare("INSERT INTO google_accounts VALUES(?,?)").run(subject, lastInsertRowid);
  return { userId: Number(lastInsertRowid) };
}
