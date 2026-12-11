import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { ProofCapture, ProofContentType } from "../lib/proof-media";

export async function storeCapturedProof(sql: Pool, pactId: number, authorId: number, capture: ProofCapture, submittedAt: number) {
  const { rows: [result] } = await sql.query<{ member: boolean }>(`
    WITH membership AS (
      SELECT p.activity FROM pacts p JOIN members m ON m.pact=p.id
      WHERE p.id=$1 AND m.user_id=$2
    ), submitted AS (
      INSERT INTO proofs (pact, author, submission_id, title, explanation, submitted_at,
        media_content_type, image_key, video_key)
      SELECT $1, $2, $3, COALESCE(NULLIF($4, ''), activity), $5, $6, $7,
        CASE WHEN $7 LIKE 'image/%' THEN $8::uuid END,
        CASE WHEN $7 LIKE 'video/%' THEN $8::uuid END
      FROM membership
      ON CONFLICT (pact, author, submission_id) DO NOTHING
      RETURNING image_key, video_key
    ), stored AS (
      INSERT INTO proof_media (id, bytes)
      SELECT COALESCE(image_key, video_key), $9 FROM submitted
    )
    SELECT EXISTS (SELECT 1 FROM membership) AS member
  `, [pactId, authorId, capture.submissionId, capture.title, capture.explanation,
    submittedAt, capture.contentType, randomUUID(), capture.bytes]);
  return result.member;
}

export async function readProofMedia(sql: Pool, proofId: number, viewerId: number) {
  const { rows: [row] } = await sql.query<{ bytes: Buffer; content_type: ProofContentType }>(`
    SELECT media.bytes, p.media_content_type AS content_type
    FROM proofs p JOIN members m ON m.pact=p.pact
    JOIN proof_media media ON media.id=COALESCE(p.image_key, p.video_key)
    WHERE p.id=$1 AND m.user_id=$2
  `, [proofId, viewerId]);
  return row;
}
