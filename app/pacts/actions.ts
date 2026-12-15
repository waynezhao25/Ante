"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { account, parseRecordId } from "../account/store";
import { db } from "../database/postgres";
import { storeCapturedProof } from "../database/proof-media";
import { findProofUpload, finishProofUpload, reserveProofUpload } from "../database/proof-uploads";
import { storeProofClarification, storeProofReview } from "../database/proof-reviews";
import { checkSubmittedProof, proofAnalysisEnabled } from "./proof-analysis";
import type { ProofCaptureMode } from "../lib/proofs";
import { captureRequired, matchesCaptureMode, readProofCapture, readProofFields, validSubmissionId, validUploadSize } from "../lib/proof-media";
import { BLANK_PROOF_VIDEO_ERROR } from "../lib/proof-video-content";
import { inspectProofVideo } from "../lib/proof-video-inspection";
import { createProofUploadUrl, proofObjectStorageConfigured, proofObjectStorageEnabled, verifyProofObject } from "./proof-storage";

const denied = "Join this pact before submitting proof.";
const storageUnavailable = "Proof uploads are temporarily unavailable.";
const expired = "This upload expired. Discard the preview and capture your proof again.";
const invalidFile = "Ante couldn’t verify this file. Discard the preview and try again.";
const inspectionUnavailable = "Ante couldn’t check this file right now. Try submitting it again.";

export async function saveProof(pact: string, data: FormData) {
  if (proofObjectStorageEnabled()) return captureRequired;
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return denied;
  const capture = await readProofCapture(data);
  if (typeof capture === "string") return capture;
  if (capture.contentType.startsWith("video/")) {
    const submission = { pactId, authorId: user.id, submissionId: capture.submissionId };
    const state = await findProofUpload(db(), submission);
    if (state.status === "saved") {
      revalidatePath("/pacts");
      return null;
    }
    if (state.status === "denied") return denied;
    const verdict = await inspectProofVideo(capture.bytes, capture.contentType);
    if (verdict === "blank") return BLANK_PROOF_VIDEO_ERROR;
    if (verdict === "invalid") return invalidFile;
    if (verdict === "unavailable") return inspectionUnavailable;
  }
  const analyze = proofAnalysisEnabled();
  const { member, proofId } = await storeCapturedProof(db(), pactId, user.id, capture, Date.now(), analyze ? "pending" : "unavailable");
  if (!member) return denied;
  if (analyze && proofId !== null) after(() => checkSubmittedProof(proofId));
  revalidatePath("/pacts");
  return null;
}

export async function beginProofUpload(pact: string, submissionId: string, type: string, size: number, mode: ProofCaptureMode) {
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return { error: denied };
  if (!proofObjectStorageConfigured()) return { error: storageUnavailable };
  if (!validSubmissionId(submissionId)) return { error: "Start a new proof submission and try again." };
  if (!matchesCaptureMode(mode, type)) return { error: captureRequired };
  if (!validUploadSize(type, size)) return { error: "The limit is 5 MB per photo and 12 MB per recording." };

  const state = await reserveProofUpload(db(), { pactId, authorId: user.id, submissionId }, type, size);
  if (state.status === "saved") {
    revalidatePath("/pacts");
    return { status: "saved" as const };
  }
  if (state.status !== "pending") return { error: state.status === "denied" ? denied : expired };
  const url = await createProofUploadUrl(state.upload);
  return url ? { status: "upload" as const, url } : { error: expired };
}

export async function finalizeProofUpload(pact: string, submissionId: string, title: string, explanation: string, mode: ProofCaptureMode) {
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return { error: denied };
  if (!proofObjectStorageConfigured()) return { error: storageUnavailable };
  const fields = readProofFields(submissionId, title, explanation);
  if (typeof fields === "string") return { error: fields };

  const submission = { pactId, authorId: user.id, submissionId };
  const state = await findProofUpload(db(), submission);
  if (state.status === "saved") {
    revalidatePath("/pacts");
    return { status: "saved" as const };
  }
  if (state.status !== "pending") return { error: state.status === "denied" ? denied : expired };
  if (!matchesCaptureMode(mode, state.upload.expected_type)) return { error: captureRequired };
  const verification = await verifyProofObject(state.upload);
  if (verification === "missing") return { status: "missing" as const };
  if (verification === "blank") return { error: BLANK_PROOF_VIDEO_ERROR };
  if (verification === "invalid") return { error: invalidFile };
  if (verification === "unavailable") return { error: inspectionUnavailable };

  const result = await finishProofUpload(db(), submission, fields, state.upload);
  if (result.status !== "saved") return { error: result.status === "denied" ? denied : expired };
  revalidatePath("/pacts");
  return { status: "saved" as const };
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
