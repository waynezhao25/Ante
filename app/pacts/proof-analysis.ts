import "server-only";

import { revalidatePath } from "next/cache";
import { db } from "../database/postgres";
import { loadPendingProofAnalysis, resolveProofAnalysis } from "../database/proof-media";
import { assessProof } from "../lib/proof-vision";

export function proofAnalysisEnabled() {
  return process.env.ANTE_PROOF_AI_ENABLED === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
}

export async function checkSubmittedProof(proofId: number) {
  const sql = db();
  const proof = await loadPendingProofAnalysis(sql, proofId, Date.now());
  if (!proof) return;
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const verdict = proofAnalysisEnabled() && apiKey
    ? await assessProof(proof, { apiKey, model: process.env.ANTE_PROOF_MODEL?.trim() || "gpt-6.2-sol" })
    : { assessment: "unavailable" as const };
  const changed = await resolveProofAnalysis(sql, proofId, verdict.assessment, Date.now(), "note" in verdict ? verdict.note : undefined);
  if (changed) revalidatePath("/pacts");
}
