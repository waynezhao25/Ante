-- Loaded in a disposable schema so independent publishers can see the same fixture.
DO $$
BEGIN
  IF current_database() <> 'ante_test'
     OR current_schema() IS NULL
     OR current_schema() !~ '^ante_fixture_[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'Use the companion test in its isolated ante_test schema';
  END IF;
END $$;

SET LOCAL TIME ZONE 'UTC';

-- 1. Two accounts with no sign-in credentials.
INSERT INTO users (id, email, hash) VALUES
  (10, 'author@example.test', ''),
  (20, 'friend@example.test', '');

-- 2. A seven-day pact that started yesterday. Both people are members.
INSERT INTO pacts (
  id, activity, days, frequency, consequence, code, invite,
  started, time_zone, first_day, tracking_from
) VALUES (
  1, 'Solve one coding problem', 7, 'Every day', '', '1234', 'fixture-only',
  (extract(epoch FROM (current_date - 1)::timestamptz) * 1000)::bigint,
  'UTC', current_date - 1, current_date - 1
);

INSERT INTO members (user_id, pact) VALUES (10, 1), (20, 1);

-- 3. The key is just a string in PostgreSQL. No S3 file is needed.
INSERT INTO proof_media (id, object_key)
VALUES ('11111111-1111-4111-8111-111111111111', 'proofs/fixture-photo.jpg');

-- 4. A scheduled check-in with the inline AI check off. Ante stores
--    these proof times in epoch milliseconds. The deadline is 24 hours
--    after the next UTC midnight.
INSERT INTO proofs (
  id, pact, author, title, explanation, submission_id, image_key,
  media_content_type, submitted_at, pact_day, scheduled_day,
  cutoff_at, review_deadline, assessment
) VALUES (
  101, 1, 10, 'Solved a coding problem', '',
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111', 'image/jpeg',
  (extract(epoch FROM current_timestamp) * 1000)::bigint,
  current_date, current_date,
  (extract(epoch FROM (current_date + 1)::timestamptz) * 1000)::bigint,
  (extract(epoch FROM (current_date + 2)::timestamptz) * 1000)::bigint,
  'unavailable'
);

-- 5. Reuse the UUID in Ante's sender test. Normally PostgreSQL generates it.
--    The defaults give us shadow mode, ready state and zero attempts.
INSERT INTO proof_review_jobs (id, proof_id, pipeline_version)
VALUES ('bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd', 101, 'synthetic-v1');

-- Leave reviews and proof_analysis_runs empty for the first exercise.
