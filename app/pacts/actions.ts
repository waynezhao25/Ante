"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { account, parseRecordId } from "../account/store";
import { db } from "../database/postgres";
import { storeCapturedProof } from "../database/proof-media";
import { storeProofClarification, storeProofReview } from "../database/proof-reviews";
import { checkSubmittedProof, proofAnalysisEnabled } from "./proof-analysis";
import { readProofCapture } from "../lib/proof-media";

export async function saveProof(pact: string, data: FormData) {
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return "Join this pact before submitting proof.";
  const capture = await readProofCapture(data);
  if (typeof capture === "string") return capture;
  const analyze = proofAnalysisEnabled();
  const { member, proofId } = await storeCapturedProof(db(), pactId, user.id, capture, Date.now(), analyze ? "pending" : "unavailable");
  if (!member) return "Join this pact before submitting proof.";
  if (analyze && proofId !== null) after(() => checkSubmittedProof(proofId));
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
  const saved = await storeProofReview(db(), proofId, user.id, decision as "approved" | "rejected", note.trim(), Date.now());
  if (!saved) return "This proof is unavailable for review.";
  revalidatePath("/pacts");
  return null;
}

export async function saveClarification(id: string, note: string) {
  const user = await account();
  const proofId = parseRecordId(id);
  if (!user || !proofId) return "This proof is unavailable for clarification.";
  if (typeof note !== "string" || !note.trim() || note.trim().length > 1000 || note.includes("\0"))
    return "Add a clarification of up to 1,000 characters.";
  const saved = await storeProofClarification(db(), proofId, user.id, note.trim(), Date.now());
  if (!saved) return "This proof is unavailable for clarification.";
  revalidatePath("/pacts");
  return null;
}
