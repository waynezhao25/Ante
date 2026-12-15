CREATE TABLE proof_review_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proof_id INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  pipeline_version TEXT NOT NULL CHECK (btrim(pipeline_version) <> ''),
  mode TEXT NOT NULL DEFAULT 'shadow' CHECK (mode = 'shadow'),
  state TEXT NOT NULL DEFAULT 'ready'
    CHECK (state IN ('ready', 'running', 'completed', 'skipped', 'failed')),

  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  next_publish_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  publish_attempts INTEGER NOT NULL DEFAULT 0 CHECK (publish_attempts >= 0),
  published_at TIMESTAMPTZ,

  attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  stop_code TEXT CHECK (stop_code IN (
    'peer_decided', 'clarified', 'expired', 'withdrawn', 'ineligible',
    'attempt_limit', 'invalid_input', 'delivery_failed'
  )),

  UNIQUE (proof_id, pipeline_version, mode),
  CHECK ((state = 'running') = (lease_token IS NOT NULL)),
  CHECK ((state = 'running') = (lease_until IS NOT NULL)),
  CHECK ((state IN ('completed', 'skipped', 'failed')) = (finished_at IS NOT NULL)),
  CHECK ((state IN ('skipped', 'failed')) = (stop_code IS NOT NULL)),
  CHECK (state NOT IN ('running', 'completed') OR attempt_count > 0)
);

CREATE INDEX proof_jobs_unsent ON proof_review_jobs (next_publish_at, id)
  WHERE published_at IS NULL AND state = 'ready';
CREATE INDEX proof_jobs_leases ON proof_review_jobs (lease_until)
  WHERE state = 'running';

CREATE TABLE proof_analysis_runs (
  job_id UUID NOT NULL REFERENCES proof_review_jobs(id) ON DELETE CASCADE,
  attempt_no SMALLINT NOT NULL CHECK (attempt_no BETWEEN 1 AND 3),
  outcome TEXT NOT NULL DEFAULT 'running'
    CHECK (outcome IN ('running', 'succeeded', 'error', 'discarded')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at TIMESTAMPTZ,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_revision TEXT,
  sample_ms INTEGER[] NOT NULL DEFAULT '{}',
  finding TEXT CHECK (finding IN ('supported', 'unclear', 'unrelated')),
  reason_code TEXT,
  evidence_indices SMALLINT[] NOT NULL DEFAULT '{}',
  error_code TEXT CHECK (error_code IN (
    'media_read', 'decode', 'timeout', 'rate_limited',
    'provider_error', 'invalid_response', 'lease_expired'
  )),
  input_tokens INTEGER CHECK (input_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens >= 0),
  cost_usd NUMERIC(14,8) CHECK (cost_usd >= 0),

  PRIMARY KEY (job_id, attempt_no),
  CHECK ((outcome = 'running') = (finished_at IS NULL)),
  CHECK ((outcome = 'error') = (error_code IS NOT NULL)),
  CHECK ((outcome = 'succeeded') = (finding IS NOT NULL)),
  CHECK ((outcome = 'succeeded') = (reason_code IS NOT NULL)),
  CHECK (finding IS NULL OR (finding, reason_code) IN (
    ('supported', 'rule_visible'), ('unclear', 'insufficient_detail'),
    ('unrelated', 'different_activity')
  )),
  CHECK (outcome <> 'succeeded' OR cardinality(sample_ms) > 0),
  CHECK (array_position(sample_ms, NULL) IS NULL AND 0 <= ALL(sample_ms)),
  CHECK (array_position(evidence_indices, NULL) IS NULL),
  CHECK (outcome = 'succeeded' OR cardinality(evidence_indices) = 0),
  CHECK (0 <= ALL(evidence_indices) AND cardinality(sample_ms) > ALL(evidence_indices)),
  CHECK (finding IS DISTINCT FROM 'supported' OR cardinality(evidence_indices) > 0)
);

CREATE UNIQUE INDEX proof_runs_one_success ON proof_analysis_runs (job_id)
  WHERE outcome = 'succeeded';
CREATE UNIQUE INDEX proof_runs_one_active ON proof_analysis_runs (job_id)
  WHERE outcome = 'running';
