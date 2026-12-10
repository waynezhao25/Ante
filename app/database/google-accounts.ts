import { transaction } from "./postgres";

type GoogleIdentity = { subject: string; email: string };
type Result = { userId: number } | { error: string };

export function resolveGoogleAccount(
  identity: GoogleIdentity,
  linkUserId: number | null,
): Promise<Result> {
  const subject = identity.subject;
  const email = identity.email.trim().toLowerCase();
  return transaction(async (client) => {
    // Give concurrent callbacks for the same Google subject a single account decision.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('ante.google:' || $1, 0))", [subject]);
    const { rows: [google] } = await client.query<{ user_id: number }>(
      "SELECT user_id FROM google_accounts WHERE subject=$1", [subject],
    );
    if (google) {
      return linkUserId === null || linkUserId === google.user_id
        ? { userId: google.user_id }
        : { error: "This Google account is already linked to another Ante account." };
    }

    if (linkUserId !== null) {
      const { rows: [existing] } = await client.query<{ id: number }>(
        "SELECT id FROM users WHERE email=$1", [email],
      );
      if (existing?.id !== linkUserId)
        return { error: "Choose the Google account that uses your Ante email address." };
      const linked = await client.query(`
        INSERT INTO google_accounts(subject,user_id) VALUES($1,$2) ON CONFLICT(user_id) DO NOTHING
      `, [subject, linkUserId]);
      return linked.rowCount
        ? { userId: linkUserId }
        : { error: "Your Ante account already has a Google account linked." };
    }

    // Google-only accounts use an empty password hash so password login always fails.
    const { rows: [created] } = await client.query<{ id: number }>(`
      INSERT INTO users(email,hash) VALUES($1,'') ON CONFLICT(email) DO NOTHING RETURNING id
    `, [email]);
    if (!created) return { error: "Sign in with your password first, then choose Link Google account." };
    await client.query("INSERT INTO google_accounts(subject,user_id) VALUES($1,$2)", [subject, created.id]);
    return { userId: created.id };
  });
}
