import type { Pool, PoolClient } from "pg";
import type { Assessment, Status } from "../lib/proofs";
import { transaction } from "./postgres";

type ReviewDecision = Exclude<Status, "pending">;

type ReviewState = {
  assessment: Assessment | null;
  scheduled_day: string | null;
  cutoff_at: string | null;
  review_deadline: string | null;
  clarification: string | null;
};
type Decisions = { decision: ReviewDecision | null; latest_decision: ReviewDecision | null };

export function canReviewProof(proof: ReviewState, decisions: Decisions, now: number) {
  const followUp = proof.clarification !== null;
  const deadlineApplies = Boolean(proof.scheduled_day) || followUp;
  return proof.assessment !== "passed" && (!deadlineApplies || now < Number(proof.review_deadline)) &&
    !(followUp ? decisions.latest_decision : decisions.decision);
}

export function canClarifyProof(proof: ReviewState, decisions: Decisions, now: number) {
  return decisions.decision === "rejected" && proof.clarification === null &&
    proof.cutoff_at !== null && now >= Number(proof.cutoff_at) && now < Number(proof.review_deadline);
}

async function lockProof(client: PoolClient, proofId: number, actorId: number) {
  const { rows: [proof] } = await client.query<ReviewState & { author: number }>(`
    SELECT p.author, p.assessment, p.scheduled_day::text, p.cutoff_at, p.review_deadline, p.clarification
    FROM proofs p JOIN members m ON m.pact=p.pact
    WHERE p.id=$1 AND m.user_id=$2
    FOR UPDATE OF p
  `, [proofId, actorId]);
  if (!proof) return undefined;

  // Read decisions after acquiring the lock, including those committed while it was waiting.
  const { rows: [decisions] } = await client.query<Decisions>(`
    SELECT r.decision, latest.decision AS latest_decision
    FROM proofs p LEFT JOIN reviews r ON r.proof=p.id
    LEFT JOIN clarification_reviews latest ON latest.proof=p.id WHERE p.id=$1
  `, [proofId]);
  return { proof, decisions };
}

export async function storeProofReview(sql: Pool, proofId: number, reviewer: number, decision: ReviewDecision, note: string, now: number) {
  return transaction(async (client) => {
    const locked = await lockProof(client, proofId, reviewer);
    if (!locked || locked.proof.author === reviewer || !canReviewProof(locked.proof, locked.decisions, now)) return false;
    const table = locked.proof.clarification === null ? "reviews" : "clarification_reviews";
    const result = await client.query(`
      INSERT INTO ${table}(proof, reviewer, decision, note, reviewed_at)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (proof) DO NOTHING
    `, [proofId, reviewer, decision, note, now]);
    return result.rowCount === 1;
  }, sql);
}

export async function storeProofClarification(sql: Pool, proofId: number, author: number, note: string, now: number) {
  return transaction(async (client) => {
    const locked = await lockProof(client, proofId, author);
    if (!locked || locked.proof.author !== author || !canClarifyProof(locked.proof, locked.decisions, now)) return false;
    await client.query("UPDATE proofs SET clarification=$2, clarified_at=$3 WHERE id=$1", [proofId, note, now]);
    return true;
  }, sql);
}
