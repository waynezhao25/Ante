# Ante proof review database and SQS contract

Draft v1 · December 15, 2026 · [Infrastructure plan](superpowers/plans/2026-12-13-proof-reader-infrastructure.md) · [Phase 2 Python publisher guide](phase-2-python-publisher.md)

**Saving proof and earning credit are separate events.** A member can save a capture and receive peer review immediately. The design uses PostgreSQL to track work, SQS to carry the job ID and S3 to hold the private capture. The Python worker runs locally against synthetic data. EC2 remains a candidate for a later hosted trial.

For the first trial, enable only explicitly enrolled synthetic captures. Run in **shadow mode**, which means results stay private and never affect a streak, a review or a profile. Keep the current inline AI check off. Migration 008 defines both tables. Confirm the migration in each target environment before use.

## How the records fit together

```mermaid
erDiagram
    pacts ||--o{ proofs : contains
    proof_media |o--o{ proofs : "image_key or video_key"
    proofs ||--o| reviews : receives
    reviews ||--o| clarification_reviews : "may be reconsidered"
    proofs ||--o{ proof_review_jobs : "one per reader version and mode"
    proof_review_jobs ||--o{ proof_analysis_runs : attempts

    proofs {
        integer id PK
        integer pact FK
        integer author
        uuid submission_id
        uuid image_key FK
        uuid video_key FK
        date scheduled_day
        bigint review_deadline
        text assessment
    }
    proof_media {
        uuid id PK
        text object_key
        bytea bytes
    }
    proof_review_jobs {
        uuid id PK
        integer proof_id FK
        text pipeline_version
        text mode
        text state
        timestamptz published_at
        smallint attempt_count
        timestamptz lease_until
    }
    proof_analysis_runs {
        uuid job_id PK, FK
        smallint attempt_no PK
        text outcome
        text finding
        text reason_code
        text model
        numeric cost_usd
    }
```

The diagram shows selected fields. Every new proof points to one media row through either `image_key` or `video_key`. Legacy text proofs may have neither. Ante creates fresh media IDs for new captures. The schema allows several proofs to reference the same media row. See the [media migration](../app/database/migrations/002-proof-media.sql) and [S3 migration](../app/database/migrations/006-proof-objects.sql).

| Identifier | What it identifies | What happens on a retry |
|---|---|---|
| `proofs.submission_id` | A member's save action within one pact | The same author, pact and submission ID return the original proof. |
| `proofs.id` | The accepted check-in | Its original day and review deadline stay fixed. |
| `proof_review_jobs.id` | One requested evaluation of that proof | All deliveries of the same job use this ID. |
| `(job_id, attempt_no)` | One worker attempt | A new claim gets a new number. A duplicate notification alone creates no attempt. |

## Queue message

Preview queue in `us-east-2` · `ante-preview-proof-review-v1` · [SQS Standard](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html)

```json
{
  "job_id": "bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd"
}
```

The Python publisher sends a JSON object with exactly one field, a lowercase canonical UUID string. The Python consumer rejects invalid JSON, missing, extra or duplicate fields, invalid UUIDs and other value types before looking up work. The queue name versions the message format. The database versions the reader independently. Use a separate queue and permissions per environment.

The ID is a lookup key. Only a successful claim can return a media reference. Exclude user IDs, captions, S3 keys, signed links, images, credentials and model responses from the queue and logs. The worker checks the current deadline and permissions in PostgreSQL each time.

### Example of a retry

Suppose Ante accepts proof **482** at **11:59 PM** in the pact's timezone. The worker receives the job ID above again after a timeout.

| Event | Job state | Attempt history | What friends see |
|---|---|---|---|
| Proof and job commit | `ready` | None | Pending review |
| Python takes the job | `running` | 1 running | Pending review |
| Model request times out | `ready` | 1 error | Pending review |
| Retry succeeds at 12:01 AM | `completed` | 1 error, 2 succeeded with `supported` | Pending review for the original day |
| A friend approves | `completed` | Unchanged | Approved by that friend |

If a friend decides **before** the retry ends, discard the late answer and mark the job `skipped`. A technical failure never means the member failed their habit.

## PostgreSQL schema

The SQL below mirrors [migration 008](../app/database/migrations/008-proof-review-jobs.sql). Existing definitions of [proofs and reviews](../app/database/migrations/001-initial.sql) and [pact days](../app/database/migrations/005-pact-rules.sql) stay intact.

### 1. `proof_review_jobs` tracks work and delivery

The job doubles as a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html). A blank `published_at` means delivery has yet to be confirmed. A lease is temporary ownership of a job. Only the worker holding the current, unexpired token can finish it.

```sql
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
```

**Job states.** `ready` means waiting for a worker, including a scheduled retry. `running` means a worker has a claim. The terminal states are `completed` for a valid finding, `skipped` for an ineligible or superseded check and `failed` for a technical failure that will no longer be retried.

Each immutable `pipeline_version` selects a specific rule, model configuration, prompt, sampler and output schema. Changing any of these requires a new version. A retry uses the original configuration. Each test pact maps to one explicit rule. Never silently substitute a provider or start historical reviews after a release.

### 2. `proof_analysis_runs` records each attempt

One row per claim lets us distinguish a model timeout from an unclear photo and account for retry costs. Only one attempt can finish successfully per job.

```sql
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
```

For a photo, use `sample_ms = [0]`. For a clip, `sample_ms = [0, 1200, 2400, 3600]` and `evidence_indices = [1, 3]` cite the second and fourth images at 1.2 and 3.6 seconds of **saved video**. The worker selects the samples and rejects null array elements. The model can only cite supplied indices. Validate sorted, nonnegative sample positions, distinct in-range indices and the allowed finding/reason pairs before committing.

| Finding | Reason code | Example for a rule requiring a solved coding problem |
|---|---|---|
| `supported` | `rule_visible` | The problem and accepted result are legible. |
| `unclear` | `insufficient_detail` | Typing is visible but the outcome is unreadable. |
| `unrelated` | `different_activity` | The sample shows a different activity. |

Unknown usage or cost stays null. A retry after a crash may incur another model charge even though only one successful result can be stored. Keep raw frames, transcripts, prompts and free-form model output out of both tables. Cascades remove the analysis rows if a proof is deleted. S3 deletion and retention need their own workflow.

## How the app, publisher and worker use the contract

### Phase 1 · TypeScript saves the proof and job

At [proof acceptance](../app/database/proof-media.ts), only a new eligible proof returned by the insert creates a job. The save uses the same transaction as the proof and media, including [hosted finalization](../app/database/proof-uploads.ts). Require verified media, a scheduled day, the inline check disabled and explicit server-side synthetic enrollment. A reservation, duplicate or rollback creates no job. The app returns after commit. It needs no SQS permissions.

### Phase 2 · Python publishes committed jobs

1. The [Python publisher](phase-2-python-publisher.md) handles first sends and recovery. Reserve one due, unconfirmed `ready` job for the enabled synthetic trial with zero worker attempts. Use short transactions and [SKIP LOCKED](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE). Lock the proof before the job. Recheck eligibility and deadline after locking. Mark obsolete jobs skipped.
2. Increment `publish_attempts` and advance `next_publish_at` with capped backoff. Commit and release the connection **before** sending the job UUID to SQS. A crash leaves a retry time in PostgreSQL.
3. On confirmation set only `published_at` if still null. The worker may already have claimed the job. On uncertain delivery, a later sweep can repeat the same ID. Reconcile jobs with worker activity separately. Never spend a worker attempt on a publish or overwrite a worker's state. Alert on overdue jobs even if SQS is empty.

### Phase 3 · Python consumes, claims and processes jobs

Use narrow database operations for claim, renewal and completion. A claim returns only the token, attempt number, expiry, pipeline version, rule and authorized media reference needed by that worker. The worker needs no general permission to edit proofs, reviews or profiles. Enforce the following cross-table rules in those operations.

1. **Claim.** Resolve the job, lock the proof first and the job second, then reread the current decisions and database time. Follow the [peer review locking order](../app/database/proof-reviews.ts). Return immediately for a terminal job. If eligibility has ended, mark the job skipped without starting a new attempt. Defer a busy or early retry without consuming an attempt. On an expired lease, close the prior running attempt with `lease_expired` before claiming again. Enforce the attempt limit even after a crash. Increment `attempt_count`, issue a fresh token, set `lease_until` and insert the matching running attempt in one transaction.
2. **Check eligibility at claim and completion.** Confirm enrollment, membership, the original immutable media link, a scheduled day, the legacy check disabled and no peer decision or clarification. Verify that the media ID still matches the one returned with the claim before saving the result. Compare `proofs.review_deadline` (epoch milliseconds) with `extract(epoch FROM clock_timestamp()) * 1000` [after locking](https://www.postgresql.org/docs/17/functions-datetime.html). A missing deadline or reaching the deadline disqualifies the job. Never change the accepted timestamp, scheduled day or review window.
3. **Process outside the transaction.** Read only the linked capture, prepare samples with FFmpeg and invoke the pinned model. Clean up temporary files. Renew the database lease and [SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html) during long jobs. A lost claim cannot write a result or acknowledge another worker's work.
4. **Finish atomically.** Lock in the same order. Require the matching live token and attempt number. Commit the attempt and job state together, clear both lease fields and set the corresponding finish times. A successful attempt stores the hidden finding and completes the job. If a peer won the race, discard the finding and mark the job skipped. Never write `proofs.assessment` or a peer decision. [Ante treats a passed assessment as final](../app/database/proof-reviews.ts).

### Retries and message deletion

| Situation | Database action | SQS action |
|---|---|---|
| Success, permanent failure or ineligible proof | Commit `completed`, `failed` or `skipped`. Close any owned attempt. | Delete the message after commit. |
| Already terminal or confirmed deleted job | No further model call. | Delete the redundant message after confirming state. |
| Active claim or retry time still in the future | Leave the active attempt alone. | Defer visibility until it can be claimed. |
| Temporary failure | Close the attempt with an error. Clear the lease, return to `ready` and set `next_attempt_at`. Keep `published_at` intact. | Delay redelivery of the same message. Do not send another. |
| Worker crashes | After lease expiry another worker can close the abandoned run and retry within the attempt limit. | Let the message become visible again. |
| Malformed message or database unreachable | No inference. Never interpret database failure as a deleted job. | Leave unacknowledged for bounded redelivery and isolation. |

**Trial limits.** Allow three worker attempts per job. After a third failure, commit `failed` with `attempt_limit`. The Preview queue uses `maxReceiveCount=5` for redirection to [the dead-letter queue](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html) `ante-preview-proof-review-v1-dlq`. Receives and attempts count different events. Alert on dead letters, overdue ready jobs and expired leases. Reconcile with PostgreSQL before replaying. Never reopen a completed job or bypass the review deadline.

## Checks before implementation is considered ready

- An abandoned capture creates no work. Saving the same capture twice creates one proof and one job. An SQS outage leaves a committed job available for the publisher.
- Two workers receiving the same ID yield one active claim. A late token loses after reassignment. A crash after commit and before deletion creates no second result.
- A peer review during inference, a revoked grant or a deadline reached while waiting for a lock causes the stale answer to be discarded. Neither a retry nor an outage affects the member's day.
- Rehearse 10 and 50 synthetic check-ins. Compare database results with model calls, latency and costs. Confirm that queue bodies, logs, profiles and user-facing queries expose no private analysis.
- Keep real media out of this trial. Leave training, historical backfills and automatic credit disabled. Each would need its own decision and permissions.

## Local worker rehearsal

December 24, 2026. From the repository root with the local test database running:

```sh
export TEST_DATABASE_URL="$(node --env-file=.env.local -p 'process.env.TEST_DATABASE_URL || ""')"
cd services/proof-reader
.venv/bin/python -m proof_reader --once --simulate-worker
```

The command creates a disposable schema, publishes one synthetic job to an in-memory queue and delivers it twice. Expect `deliveries=2 simulated_reviews=1`. The reader returns a fixed unclear finding. This checks the database workflow without fetching media or calling a model. The command refuses `--preview-sqs` in this mode.

The [worker](../services/proof-reader/proof_reader/worker.py) accepts a message body and an injected reader. The caller supplies server-controlled enrollment and provider metadata. `ack` permits deletion only after commit. `defer` leaves the message for retry. `reject` leaves malformed messages for isolation. Database errors propagate and must prevent acknowledgement.

The [receiver](../services/proof-reader/proof_reader/receiver.py) takes an injected SQS client. Each call polls for one message for up to 20 seconds. Use a client with a longer read timeout. The worker requests 90 seconds of visibility and a 60-second database lease. During slow work, it renews ownership and then visibility every 20 seconds. A failed renewal prevents saving or acknowledging the result. A synchronous reader already in progress can still finish. Ordinary deferrals delay another receive by 60 seconds. The live receiver remains disconnected.

### Rehearse media preparation

Install the [Python dependencies](../services/proof-reader/requirements.txt) in the project virtual environment. Put `ffmpeg` and `ffprobe` on the path. The generated fixtures use the FFmpeg test source, H.264 (libx264) and VP8 (libvpx). From the repository root, with the disposable local database running, use these commands.

```sh
export TEST_DATABASE_URL="$(node --env-file=.env.local -p 'process.env.TEST_DATABASE_URL || ""')"
cd services/proof-reader
.venv/bin/python -m proof_reader --once --simulate-media
```

Expect `captures=3 deliveries=6 simulated_reviews=3 samples=13`. The [rehearsal](../services/proof-reader/proof_reader/rehearsal.py) uses a generated JPEG in PostgreSQL and silent MP4 and WebM clips in memory. Each capture runs in a disposable schema. Each delivery is replayed after commit. The local reviewer always returns `unclear` and writes no official assessment. Both simulation flags reject `--preview-sqs`. No AWS credentials, personal captures or model calls are needed.

1. The [loader](../services/proof-reader/proof_reader/media.py) checks enrollment, lease, deadline, current peer decisions, membership and the original media reference. It releases the database connection before reading a private object. It closes the stream and checks access again after the download. Signature and size checks cover photos through 5 MiB and videos through 12 MiB.
2. The [extractor](../services/proof-reader/proof_reader/frames.py) accepts a photo or up to 30 seconds of saved video. It prepares up to six ordered JPEGs using actual presentation times. It strips metadata, drops audio and removes temporary files. Limits include four million pixels per input frame, 1,800 video frames, a 1,280-pixel output edge and a 12-second timeout per subprocess.
3. The [reader](../services/proof-reader/proof_reader/reader.py) rechecks eligibility after extraction. Only the habit rule and ordered images cross the reviewer boundary. The worker owns the timestamps. The response must contain exactly `finding`, `reason` and `evidence_indices`. Each citation is a distinct zero-based image index. A supported finding requires at least one citation. Storage, decoding and invalid response errors use the bounded retry policy.
4. The worker locks the proof, job and active attempt before checking the deadline and ownership again. A peer decision overrides a pending analysis. A retry must match the configured provider and model, and the original attempt. The `synthetic-v1` pipeline is pinned to `local/simulated`. A real adapter requires a separate version and explicit synthetic enrollment.

On December 24, 2026, two additional local rehearsals used four consumer threads with 10 and 50 synthetic jobs. Replaying every delivery produced 10 and 50 hidden results from 20 and 100 deliveries respectively, with 40 and 215 sampled images. The original proof rows stayed unchanged and no peer decisions were written. The runs used generated media, local PostgreSQL and in-memory storage and queue clients. Live AWS delivery to the worker, provider latency, cost and model accuracy remain unmeasured.
