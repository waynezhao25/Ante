ALTER TABLE proof_media
    ALTER COLUMN bytes DROP NOT NULL,
    ADD COLUMN object_key TEXT UNIQUE CHECK (object_key LIKE 'proofs/_%'),
    ADD CONSTRAINT proof_media_one_source
        CHECK ((bytes IS NULL) <> (object_key IS NULL));

CREATE TABLE proof_uploads (
  pact INTEGER NOT NULL REFERENCES pacts(id),
  author INTEGER NOT NULL REFERENCES users(id),
  submission_id UUID NOT NULL,
  object_key TEXT NOT NULL UNIQUE CHECK (object_key LIKE 'proofs/_%'),
  expected_type TEXT NOT NULL CHECK (expected_type IN (
    'image/jpeg', 'image/png', 'image/webp', 'video/webm', 'video/mp4'
  )),
  expected_size INTEGER NOT NULL CHECK (expected_size BETWEEN 1 AND
    CASE WHEN expected_type LIKE 'image/%' THEN 5242880 ELSE 12582912 END
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (pact, author, submission_id)
);