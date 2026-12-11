ALTER TABLE pacts
  ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  ADD COLUMN first_day DATE,
  ADD COLUMN tracking_from DATE NOT NULL DEFAULT ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::date + 1);

ALTER TABLE members ADD COLUMN joined_at BIGINT;

ALTER TABLE proofs
  ADD COLUMN pact_day DATE,
  ADD COLUMN scheduled_day DATE,
  ADD COLUMN cutoff_at BIGINT,
  ADD COLUMN review_deadline BIGINT,
  ADD COLUMN assessment TEXT CHECK (assessment IN ('pending', 'passed', 'flagged', 'unavailable')),
  ADD COLUMN assessment_note TEXT,
  ADD COLUMN clarification TEXT,
  ADD COLUMN clarified_at BIGINT,
  ADD CONSTRAINT proofs_clarification_check CHECK ((clarification IS NULL) = (clarified_at IS NULL));

CREATE TABLE clarification_reviews (
  proof INTEGER PRIMARY KEY REFERENCES reviews(proof),
  reviewer INTEGER NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  note TEXT NOT NULL,
  reviewed_at BIGINT NOT NULL,
  CHECK (decision <> 'rejected' OR length(trim(note)) > 0)
);

CREATE TRIGGER require_peer BEFORE INSERT ON clarification_reviews
FOR EACH ROW EXECUTE FUNCTION require_peer_review();
