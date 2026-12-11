CREATE TABLE profile_posts (
  proof_id INTEGER PRIMARY KEY REFERENCES proofs(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  posted_at BIGINT NOT NULL
);

CREATE INDEX proofs_by_author ON proofs(author, id);
