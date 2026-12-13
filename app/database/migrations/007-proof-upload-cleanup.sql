ALTER TABLE proof_uploads ADD COLUMN cleanup_after TIMESTAMPTZ;

CREATE INDEX proof_uploads_by_cleanup_due
  ON proof_uploads (COALESCE(cleanup_after, expires_at), object_key);
