import type { DatabaseSync } from "node:sqlite";
import { dayKey, type Pact, type Proof, type Status } from "../lib/proofs";

export function readPactWorkspace(sql: DatabaseSync, viewerId: number, now: Date) {
  const checkInDay = dayKey(now);
  const rows = sql.prepare(`
    SELECT p.id AS pact_id, p.activity, p.frequency, m.user AS member_id,
      pr.id AS proof_id, pr.title, pr.problem_number, pr.difficulty, pr.explanation,
      pr.submitted_at, pr.image IS NOT NULL AS has_image, r.decision, r.note, r.reviewer
    FROM members viewer
    JOIN pacts p ON p.id=viewer.pact
    JOIN members m ON m.pact=p.id AND m.user IS NOT NULL
    LEFT JOIN proofs pr ON pr.pact=p.id AND pr.author=m.user
    LEFT JOIN reviews r ON r.proof=pr.id
    WHERE viewer.user=?
    ORDER BY p.id DESC, (m.user=viewer.user) DESC, m.user
  `).all(viewerId);

  const pacts: Pact[] = [];
  const proofs: Proof[] = [];
  for (const row of rows) {
    const pactId = String(row.pact_id);
    let pact = pacts.at(-1);
    if (pact?.id !== pactId) {
      pact = { id: pactId, name: String(row.activity), frequency: String(row.frequency), checkIns: [] };
      pacts.push(pact);
    }

    const memberId = String(row.member_id);
    let checkIn = pact.checkIns.at(-1);
    if (checkIn?.memberId !== memberId) {
      const mine = row.member_id === viewerId;
      checkIn = { memberId, label: mine ? "You" : `Member ${memberId}`, mine, pending: 0, approved: 0, rejected: 0 };
      pact.checkIns.push(checkIn);
    }

    if (row.proof_id === null) continue;
    const submitted = new Date(Number(row.submitted_at));
    const status = (row.decision ?? "pending") as Status;
    if (dayKey(submitted) === checkInDay) checkIn[status] += 1;

    proofs.push({
      id: String(row.proof_id), pactId, mine: checkIn.mine, author: checkIn.label,
      problem: String(row.title), number: String(row.problem_number ?? ""),
      difficulty: String(row.difficulty), text: String(row.explanation),
      submittedAt: submitted.toISOString(), status,
      image: row.has_image ? `/proofs/image?id=${row.proof_id}` : undefined,
      review: row.decision ? `Member ${row.reviewer}: ${row.note || row.decision}` : undefined,
    });
  }

  proofs.sort((first, second) => Date.parse(second.submittedAt) - Date.parse(first.submittedAt));
  return { pacts, proofs, checkInDay };
}
