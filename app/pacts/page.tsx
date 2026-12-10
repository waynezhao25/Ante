import { redirect } from "next/navigation";
import { account, db } from "../account/store";
import Workspace from "../workspace";
import type { Pact, Proof, Status } from "../lib/proofs";

export default async function PactsPage() {
  const user = await account();
  if (!user) redirect("/?mode=signin");
  const sql = db();
  const pacts = sql.prepare(`
    SELECT CAST(p.id AS TEXT) AS id, p.activity AS name, p.frequency
    FROM pacts p JOIN members m ON m.pact=p.id WHERE m.user=? ORDER BY p.id DESC
  `).all(user.id).map(row => ({
    id: String(row.id), name: String(row.name), frequency: String(row.frequency),
  } satisfies Pact));
  const rows = sql.prepare(`
    SELECT p.id, p.pact, p.author, p.title, p.problem_number, p.difficulty, p.explanation,
      p.submitted_at, p.image IS NOT NULL AS has_image, r.decision, r.note, r.reviewer
    FROM members m JOIN proofs p ON p.pact=m.pact LEFT JOIN reviews r ON r.proof=p.id
    WHERE m.user=? ORDER BY p.submitted_at DESC
  `).all(user.id);
  const proofs: Proof[] = rows.map(row => ({
    id: String(row.id), pactId: String(row.pact), mine: row.author === user.id,
    author: row.author === user.id ? "You" : `Member ${row.author}`,
    problem: String(row.title), number: String(row.problem_number ?? ""),
    difficulty: String(row.difficulty), text: String(row.explanation),
    submittedAt: new Date(Number(row.submitted_at)).toISOString(),
    status: (row.decision ?? "pending") as Status,
    image: row.has_image ? `/proofs/image?id=${row.id}` : undefined,
    review: row.decision ? `Member ${row.reviewer}: ${row.note || row.decision}` : undefined,
  }));
  return <Workspace pacts={pacts} proofs={proofs} />;
}
