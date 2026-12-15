import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ProofContentType, ProofFields, StoredProofMedia } from "../lib/proof-media";
import { isScheduled, memberStart, pactCutoff, reviewDeadline, scheduleFromRow, type ScheduleRow } from "../lib/pact-schedule";
import { dayKey, type Assessment } from "../lib/proofs";
import { transaction } from "./postgres";

// Only server-controlled synthetic fixtures opt in. User submissions default to no job.
export type ShadowPipeline = "synthetic-v1" | null;

export async function storeCapturedProof(
  sql: Pool | PoolClient, pactId: number, authorId: number,
  capture: ProofFields & { contentType: ProofContentType } & ({ bytes: Buffer } | { objectKey: string }),
  submittedAt: number, assessment: "pending" | "unavailable" = "unavailable",
  pipeline: ShadowPipeline = null,
) {
  const { rows: [row] } = await sql.query<ScheduleRow & { joined_at: string | null }>(`
    SELECT p.time_zone, p.first_day::text, p.tracking_from::text, p.days, p.frequency, p.started, m.joined_at
    FROM pacts p JOIN members m ON m.pact=p.id
    WHERE p.id=$1 AND m.user_id=$2
  `, [pactId, authorId]);
  if (!row) return { member: false, proofId: null };

  const schedule = scheduleFromRow(row);
  const day = dayKey(submittedAt, schedule.timeZone);
  const eligible = day >= memberStart(schedule, row.joined_at) && isScheduled(schedule, day);
  const cutoff = pactCutoff(day, schedule.timeZone);
  const reviewVersion = eligible && assessment === "unavailable" ? pipeline : null;
  const { rows: [result] } = await sql.query<{ member: boolean; proof_id: number | null }>(`
    WITH membership AS (
      SELECT p.activity FROM pacts p JOIN members m ON m.pact=p.id
      WHERE p.id=$1 AND m.user_id=$2
    ), submitted AS (
      INSERT INTO proofs (pact, author, submission_id, title, explanation, submitted_at,
        media_content_type, image_key, video_key, pact_day, scheduled_day, cutoff_at, review_deadline, assessment)
      SELECT $1, $2, $3, COALESCE(NULLIF($4, ''), activity), $5, $6, $7,
        CASE WHEN $7 LIKE 'image/%' THEN $8::uuid END,
        CASE WHEN $7 LIKE 'video/%' THEN $8::uuid END, $10, $11, $12, $13, $14
      FROM membership
      ON CONFLICT (pact, author, submission_id) DO NOTHING
      RETURNING id, image_key, video_key
    ), stored AS (
      INSERT INTO proof_media (id, bytes, object_key)
      SELECT COALESCE(image_key, video_key), $9, $15 FROM submitted
    ), review_job AS (
      INSERT INTO proof_review_jobs (
        proof_id, pipeline_version
      )
      SELECT id, $16::text
      FROM submitted
      WHERE $16::text IS NOT NULL
    )
    SELECT EXISTS (SELECT 1 FROM membership) AS member, (SELECT id FROM submitted) AS proof_id
  `, [pactId, authorId, capture.submissionId, capture.title, capture.explanation,
    submittedAt, capture.contentType, randomUUID(), "bytes" in capture ? capture.bytes : null,
    day, eligible ? day : null, cutoff, reviewDeadline(cutoff), assessment,
    "objectKey" in capture ? capture.objectKey : null, reviewVersion]);
  return { member: result.member, proofId: result.proof_id };
}

export async function readProofMedia(sql: Pool, proofId: number, viewerId: number) {
  const { rows: [row] } = await sql.query<StoredProofMedia>(`
    SELECT media.bytes, media.object_key, p.media_content_type AS content_type
    FROM proofs p JOIN members m ON m.pact=p.pact
    JOIN proof_media media ON media.id=COALESCE(p.image_key, p.video_key)
    WHERE p.id=$1 AND m.user_id=$2
  `, [proofId, viewerId]);
  return row;
}

export async function loadPendingProofAnalysis(sql: Pool, proofId: number, now: number) {
  const { rows: [row] } = await sql.query<{ bytes: Buffer; contentType: ProofContentType; activity: string }>(`
    SELECT media.bytes, p.media_content_type AS "contentType", pact.activity
    FROM proofs p JOIN pacts pact ON pact.id=p.pact
    JOIN proof_media media ON media.id=COALESCE(p.image_key, p.video_key)
    WHERE p.id=$1 AND media.bytes IS NOT NULL AND p.assessment='pending' AND p.review_deadline>$2 AND p.clarification IS NULL
      AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.proof=p.id)
  `, [proofId, now]);
  return row;
}

export async function resolveProofAnalysis(sql: Pool, proofId: number, assessment: Exclude<Assessment, "pending">, now: number, note?: string) {
  return transaction(async (client) => {
    await client.query("SELECT id FROM proofs WHERE id=$1 FOR UPDATE", [proofId]);
    const result = await client.query(`
      UPDATE proofs p SET assessment=$2, assessment_note=$4
      WHERE p.id=$1 AND p.assessment='pending' AND p.review_deadline>$3 AND p.clarification IS NULL
        AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.proof=p.id)
    `, [proofId, assessment, now, note?.replaceAll("\0", "").trim().slice(0, 1000) || null]);
    return result.rowCount === 1;
  }, sql);
}
