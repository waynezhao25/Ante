CREATE TABLE proof_media (
  id UUID PRIMARY KEY,
  bytes BYTEA NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 12582912)
);

ALTER TABLE proofs
  ADD COLUMN submission_id UUID,
  ADD COLUMN image_key UUID REFERENCES proof_media(id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD COLUMN video_key UUID REFERENCES proof_media(id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD COLUMN media_content_type TEXT,
  ADD CONSTRAINT proofs_submission_key UNIQUE (pact, author, submission_id),
  DROP CONSTRAINT proofs_check,
  ADD CONSTRAINT proofs_attachment_check CHECK (
    (submission_id IS NULL AND image_key IS NULL AND video_key IS NULL AND media_content_type IS NULL
      AND (length(trim(explanation)) > 0 OR image IS NOT NULL))
    OR
    (submission_id IS NOT NULL AND image IS NULL AND image_type IS NULL AND media_content_type IS NOT NULL AND (
      (image_key IS NOT NULL AND video_key IS NULL AND media_content_type IN ('image/jpeg', 'image/png', 'image/webp'))
      OR (video_key IS NOT NULL AND image_key IS NULL AND media_content_type IN ('video/webm', 'video/mp4'))
    ))
  );
