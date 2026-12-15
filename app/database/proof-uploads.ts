import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ProofContentType, ProofFields } from "../lib/proof-media";
import { transaction } from "./postgres";
import { storeCapturedProof, type ShadowPipeline } from "./proof-media";

type Submission = { pactId: number; authorId: number; submissionId: string };

export type ProofUpload = {
  object_key: string;
  expected_type: ProofContentType;
  expected_size: number;
  expires_at: Date;
};

type UploadState =
  | { status: "pending"; upload: ProofUpload }
  | { status: "saved" | "denied" | "expired" | "missing" | "different" };

function submissionValues({ pactId, authorId, submissionId }: Submission) {
  return [pactId, authorId, submissionId.toLowerCase()] as const;
}

function withSubmission<T>(sql: Pool, submission: Submission, use: (client: PoolClient) => Promise<T>) {
  return transaction(async (client) => {
    // Serialize operations on one submission without holding a lock during S3 requests.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), 41344)", [submissionValues(submission).join(":")]);
    return use(client);
  }, sql);
}

type CheckedUploadState = Exclude<UploadState, { status: "pending" }>
  | { status: "pending"; upload: ProofUpload; acceptedAt: number };

async function checkSubmission(client: PoolClient, submission: Submission): Promise<CheckedUploadState> {
  const values = submissionValues(submission);
  const member = await client.query("SELECT 1 FROM members WHERE pact=$1 AND user_id=$2 FOR SHARE", values.slice(0, 2));
  if (!member.rowCount) return { status: "denied" };
  const proof = await client.query("SELECT 1 FROM proofs WHERE pact=$1 AND author=$2 AND submission_id=$3", [...values]);
  if (proof.rowCount) return { status: "saved" };
  const { rows: [row] } = await client.query<ProofUpload & { expired: boolean; checked_at: Date }>(`
    WITH locked AS MATERIALIZED (
      SELECT object_key, expected_type, expected_size, expires_at, cleanup_after FROM proof_uploads
      WHERE pact=$1 AND author=$2 AND submission_id=$3 FOR UPDATE
    ), checked AS MATERIALIZED (
      SELECT locked.*, clock_timestamp() AS checked_at FROM locked
    )
    SELECT object_key, expected_type, expected_size, expires_at, checked_at,
      cleanup_after IS NOT NULL OR checked_at >= expires_at AS expired
    FROM checked
  `, [...values]);
  if (!row) return { status: "missing" };
  const { expired, checked_at, ...upload } = row;
  if (expired) return { status: "expired" };
  return { status: "pending", upload, acceptedAt: checked_at.getTime() };
}

export function reserveProofUpload(sql: Pool, submission: Submission, type: ProofContentType, size: number) {
  return withSubmission<UploadState>(sql, submission, async (client) => {
    const state = await checkSubmission(client, submission);
    if (state.status === "pending" && (state.upload.expected_size !== size || state.upload.expected_type !== type))
      return { status: "different" };
    if (state.status === "pending") return { status: "pending", upload: state.upload };
    if (state.status !== "missing") return state;
    const { rows: [upload] } = await client.query<ProofUpload>(`
      INSERT INTO proof_uploads (pact, author, submission_id, object_key, expected_type, expected_size, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + interval '15 minutes')
      RETURNING object_key, expected_type, expected_size, expires_at
    `, [...submissionValues(submission), `proofs/${randomUUID()}`, type, size]);
    return { status: "pending", upload };
  });
}

export function findProofUpload(sql: Pool, submission: Submission) {
  return withSubmission<UploadState>(sql, submission, async (client) => {
    const state = await checkSubmission(client, submission);
    return state.status === "pending" ? { status: "pending", upload: state.upload } : state;
  });
}

export function finishProofUpload(
  sql: Pool, submission: Submission, fields: ProofFields, verified: ProofUpload,
  pipeline: ShadowPipeline = null,
) {
  return withSubmission<UploadState>(sql, submission, async (client) => {
    const state = await checkSubmission(client, submission);
    if (state.status !== "pending") return state;
    if (state.upload.object_key !== verified.object_key ||
        state.upload.expected_size !== verified.expected_size || state.upload.expected_type !== verified.expected_type)
      return { status: "different" };

    const { member } = await storeCapturedProof(client, submission.pactId, submission.authorId, {
      ...fields, objectKey: verified.object_key, contentType: verified.expected_type,
    }, state.acceptedAt, "unavailable", pipeline);
    if (!member) return { status: "denied" };

    await client.query("DELETE FROM proof_uploads WHERE pact=$1 AND author=$2 AND submission_id=$3", [...submissionValues(submission)]);
    return { status: "saved" };
  });
}
