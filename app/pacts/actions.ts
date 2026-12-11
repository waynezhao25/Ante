"use server";

import { revalidatePath } from "next/cache";
import { account, parseRecordId } from "../account/store";
import { db } from "../database/postgres";
import { storeCapturedProof } from "../database/proof-media";
import { readProofCapture } from "../lib/proof-media";

export async function saveProof(pact: string, data: FormData) {
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return "Join this pact before submitting proof.";
  const capture = await readProofCapture(data);
  if (typeof capture === "string") return capture;
  if (!await storeCapturedProof(db(), pactId, user.id, capture, Date.now()))
    return "Join this pact before submitting proof.";
  revalidatePath("/pacts");
  return null;
}

export async function saveReview(id: string, decision: string, note: string) {
  const user = await account();
  if (!user) return "Sign in to review a proof.";
  if (!["approved", "rejected"].includes(decision) || typeof note !== "string" || note.length > 1000 || note.includes("\0") ||
      (decision === "rejected" && !note.trim())) return "Check your review and include a reason for a revision.";
  const proofId = parseRecordId(id);
  if (!proofId) return "This proof is unavailable for review.";
  const result = await db().query(`INSERT INTO reviews(proof,reviewer,decision,note,reviewed_at)
    SELECT p.id,m.user_id,$3,$4,$5 FROM proofs p JOIN members m ON m.pact=p.pact
    WHERE p.id=$1 AND m.user_id=$2 AND p.author<>m.user_id ON CONFLICT(proof) DO NOTHING
  `, [proofId,user.id,decision,note.trim(),Date.now()]);
  revalidatePath("/pacts");
  return result.rowCount ? null : "This proof is unavailable for review.";
}
