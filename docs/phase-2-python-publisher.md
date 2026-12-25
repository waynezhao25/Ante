# Phase 2 · Build the Python SQS publisher

[Infrastructure roadmap](superpowers/plans/2026-12-13-proof-reader-infrastructure.md) · [Database and message contract](proof-review-contract.md) · Synthetic Preview delivery verified, December 24, 2026

**Save a synthetic proof once and recover from an SQS outage without asking the author to resubmit.** At the end, PostgreSQL should hold one proof, one job with a recorded SQS confirmation, and zero AI attempts. A friend can review the proof throughout.

## 1. Know where your code runs

```text
Vercel · Next.js / TypeScript
   │  validate the capture and save the proof, media link and eligible job
   ▼
PostgreSQL · proof_review_jobs ── commit ──→ Vercel returns “saved”
   ↕  reserve work, release locks and record confirmation
   │
Python publisher · invoked manually during the trial
   │  send the job UUID
   ▼
SQS Standard · Preview
   │
   ▼
Python worker · Phase 3
```

[storeCapturedProof](../app/database/proof-media.ts) and [finishProofUpload](../app/database/proof-uploads.ts) already save eligible jobs. Leave those functions and [migration 008](../app/database/migrations/008-proof-review-jobs.sql) intact. Normal submissions stay unenrolled. The earlier TypeScript publisher example is retired. Vercel needs no SQS client, publishing callback or queue permission.

The Python publisher owns first sends and retries. This keeps the delivery code in one place and lets you restart it independently. The trade-off is a wait until the next database check. The [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) is the existing job table. Its committed rows survive an app restart.

## 2. Start with a message you can test offline

**First assignment** — create only these three files under `services/proof-reader/`.

```text
proof_reader/__init__.py
proof_reader/publisher.py
proof_reader/tests/test_publisher.py
```

- [x] Encode a Python `UUID` as a string with `encode_job(job_id)`.
- [x] Pass the fixed ID below to `send_job()`. Parse the sent message with `json.loads` and compare the **whole dictionary** with the expected one-field object.
- [x] Add a fake sender that records each body in memory and returns a simulated message ID. Give it a failure mode for the retry exercise. Real AWS credentials and a running database are unnecessary here.

```json
{"job_id":"bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd"}
```

From `services/proof-reader/`, run `python3 -m unittest proof_reader.tests.test_publisher -v`. The test passes when only the canonical job UUID crosses the queue boundary. Leave media, S3 keys, URLs, proof IDs, account information and captions out of messages and logs.

## 3. Reserve work in PostgreSQL

[reserve_next()](../services/proof-reader/proof_reader/database.py) takes an idle Psycopg connection. It returns a job UUID after committing the reservation, or `None` if publishing is disabled or no eligible job is due. It marks obsolete jobs skipped before looking for the next candidate. Discard or release the connection before calling the sender.

The trial defaults to disabled. Pass `enabled=True` and `synthetic_pact_ids` from trusted server configuration. The inline AI switch `ANTE_PROOF_AI_ENABLED=1` disables reservations. The function does not send messages or start AI runs.

[Database tests](../services/proof-reader/proof_reader/tests/test_database.py) create a unique schema per test in local `ante_test`, apply the migrations and load a [synthetic fixture](../services/proof-reader/proof_reader/tests/synthetic-proof.sql). Each schema is dropped after its test. With `TEST_DATABASE_URL` exported for `127.0.0.1:55432/ante_test`, run the following from the repo root. Without the variable, the database-backed tests are skipped.

```sh
cd services/proof-reader
.venv/bin/python -m unittest discover -s proof_reader/tests -v
```

- [x] Build `reserve_next()`. Require an enabled trial, a server-controlled list of synthetic pacts and the old inline check disabled. An empty list or disabled switch means no work. Select only `shadow`, `synthetic-v1` jobs with state `ready`, no `published_at`, zero worker attempts and a due `next_publish_at`. Order by due time then ID.
- [x] Use a short [Psycopg transaction](https://www.psycopg.org/psycopg3/docs/basic/transactions.html). Acquire the proof lock before the job lock, matching [peer review](../app/database/proof-reviews.ts). Use [SKIP LOCKED](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE) to move past busy rows. Recheck eligibility in a fresh statement after locking.
- [x] Check active enrollment, membership, scheduled day, linked media, `assessment='unavailable'`, peer decision, clarification and deadline. Compare the database clock in milliseconds with `proofs.review_deadline`. Mark an obsolete job `skipped` with the matching `stop_code` and `finished_at`. A paused publisher leaves jobs alone.
- [x] For an eligible job, increment `publish_attempts` and advance `next_publish_at` **before committing**. Try delays of 30, 60, 120, 240 and then 300 seconds. These are starting values. A crash immediately after commit must leave a recoverable job.

**Checkpoint** — have two connections race for one job. Only one should reserve it. During a simulated slow send, another connection must be able to lock the proof for peer review.

## 4. Send, confirm and recover

[`publish_one()`](../services/proof-reader/proof_reader/publisher.py) handles one job per call. Pass a connection factory as `connect` and a queue sender as `send`. For example, the [integration tests](../services/proof-reader/proof_reader/tests/test_database.py) use a disposable database schema and an in-memory sender.

```python
job_id = publish_one(self.connect, queue.send, enabled=True, synthetic_pact_ids=[1])
```

1. Return `None` without opening a database connection if the trial is disabled, the pact list is empty or the inline AI check is on.
2. In the first `with connect()` block, reserve one eligible job. Exit the block to release the connection. If nothing is due, return `None`.
3. Send only the job UUID. Require a nonblank string `MessageId` before recording delivery.
4. In a second `with connect()` block, call `mark_published()`. If no row changed, verify that a competing confirmation already succeeded. A missing job raises an error. Return the job UUID once confirmed.

Send and database errors propagate to the caller. There is no immediate retry loop. An eligible unconfirmed job can be reserved again after `next_publish_at`. The batch stops on failure. The command that runs it should surface configuration and permission errors.

| What happened | What should survive |
|---|---|
| Process exits after reservation | The next eligible sweep can recover the job. |
| SQS accepts the message but the confirmation write fails | A repeat send may occur. The job ID stays the same. |
| Worker claims the job before confirmation | A late acknowledgement preserves the worker state, lease and attempt count. Reconcile unconfirmed jobs with worker activity separately. |
| Friend decides before the next send | Skip the job. If the decision races with a send, the worker must check again before analysis. |

`publish_attempts` counts reservations. SQS counts receives. `attempt_count` counts worker claims. Only the last consumes the three analysis attempts. [SQS Standard may deliver duplicates](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html). Phase 3 must claim jobs atomically and ignore completed work.

## 5. Run a bounded sweep and test the real interface

[`publish_due()`](../services/proof-reader/proof_reader/publisher.py) calls `publish_one()` sequentially. It returns the number of confirmed jobs and stops as soon as no eligible job is due. The default limit is 10. A custom limit must be a positive integer. The trial stays disabled by default.

```python
confirmed = publish_due(self.connect, queue.send, enabled=True, synthetic_pact_ids=[1])
```

On the first error, the function logs the confirmed count, elapsed milliseconds and exception type, then raises the original exception. Earlier confirmations remain committed. The failed job follows its retry schedule and later jobs stay available. Successful runs log counts and timing at INFO level. Batch summaries omit message bodies, job IDs and exception text.

- [x] [Batch tests](../services/proof-reader/proof_reader/tests/test_database.py) confirmed 10 jobs in one call and 50 in five calls with an in-memory sender. Each ID appeared once. Check-in times stayed unchanged and no AI runs started.
- [x] A separate local restart check interrupted the second of three sends. A new process published the untouched job, then another recovered the interrupted ID when due.
- [x] [The command-line entry point](../services/proof-reader/proof_reader/__main__.py) runs one local batch with `--once`. Without that flag it prints help and exits.
- [x] Added the [Boto3 sender](../services/proof-reader/proof_reader/sqs.py) and [offline tests](../services/proof-reader/proof_reader/tests/test_sqs.py). The tests cover successful delivery, missing receipts, denied sends, retries and the Preview command using [Botocore Stubber](https://docs.aws.amazon.com/botocore/latest/reference/stubber.html).
- [x] Verified locally on December 15, 2026. Two calls to `finishProofUpload()` per synthetic submission produced one photo job and one video job. Python confirmed both IDs with the fake sender. Ante could still read both media links.

### Run one local batch

From the repo root, load the existing test database URL and use the service’s Python environment. The local PostgreSQL server must be running.

```sh
export TEST_DATABASE_URL="$(node --env-file=.env.local -p 'process.env.TEST_DATABASE_URL || ""')"
cd services/proof-reader
.venv/bin/python -m proof_reader --once
```

Python runs `proof_reader/__main__.py` when you use `-m proof_reader`. Its argument parser sets `args.once` to true when you include the flag. Run `.venv/bin/python -m proof_reader --help` for usage.

Each invocation creates a fresh schema in local `ante_test`, loads one synthetic job, calls `publish_due()` once with a limit of 10 and an in-memory sender, then removes the schema. Expect `local-simulation publish_due confirmed=1` and a timing measurement. Repeating the command creates a new example. This mode never sends to AWS or confirms existing jobs.

The command exits with status 0 on success, 2 for invalid arguments or configuration, and 1 for a runtime failure. It refuses to run the trial when `ANTE_PROOF_AI_ENABLED=1`.

**Local restart test passed.** One Python process timed out sending a synthetic job. After advancing the retry time, a new process confirmed the same job ID. PostgreSQL showed two reservations, one confirmed job, zero analysis runs and an unchanged proof.

### How the SQS sender fits in

`publish_due()` takes a function called `send`. Local mode passes `FakeSender.send`. Preview passes `SqsSender.send`. The rest of the publisher stays the same.

1. `publish_one()` reserves a job and releases its database connection.
2. `send_job()` turns the UUID into a JSON string with only a `job_id` field.
3. `SqsSender.send(body)` passes that exact string to [Boto3 send_message](https://docs.aws.amazon.com/boto3/latest/reference/services/sqs/client/send_message.html) along with the queue URL. Encoding it again would change the message format.
4. A nonblank `MessageId` lets the publisher record `published_at`. The AI worker claims the job separately. A timeout or missing receipt can lead to a duplicate delivery of the same ID.

The sender reuses one client for a batch. Its [timeout and retry settings](https://docs.aws.amazon.com/botocore/latest/reference/config.html) allow two seconds to connect, five seconds to read, and at most two SDK attempts per send. These leave room before the first 30-second database retry. They do not impose a hard deadline on the entire operation.

To run the SQS tests from the repo root, use the following commands with the local test database running. Stubber intercepts the calls before AWS receives them.

```sh
export TEST_DATABASE_URL="$(node --env-file=.env.local -p 'process.env.TEST_DATABASE_URL || ""')"
cd services/proof-reader
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m unittest proof_reader.tests.test_sqs -v
```

## 6. Rehearse on protected Preview

- [x] Created and verified both Standard queues in Ohio (`us-east-2`) on December 15, 2026. Both use SQS-managed encryption and require HTTPS. Neither queue policy grants public access.
- [x] Verified that `ante-preview-proof-review-v1` retains messages for four days and uses `maxReceiveCount=5`. Its [dead-letter queue](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html) `ante-preview-proof-review-v1-dlq` accepts redrive only from that source. It retains messages for up to 14 days from the original enqueue time.
- [x] Applied only migration 008 on the persistent Preview database. Verified the exact ledger record, both tables and four valid indexes. No previous review jobs existed.
- [x] Saved two synthetic photo check-ins with the publisher stopped. Replaying each save created no duplicate. A peer approved one check-in before restart. It was skipped without a send.
- [x] Simulated an outage before network I/O on the other job. Verified the committed reservation, backoff and unchanged attempt count. A new process retried the same UUID through the real Boto3 sender. SQS returned a message ID. Confirmation took 45.1 seconds from job creation including the deliberate failure and retry. This is a recovery observation, not an inference benchmark.
- [x] Verified two reservations, one confirmed job, zero worker attempts, zero analysis runs and zero remaining eligible overdue jobs. The source queue subsequently reported one visible message and the dead-letter queue reported zero. Both counts are approximate. No message was received, deleted or redriven.
- [x] Removed the temporary restricted database role after the manual runs. The operator used an existing temporary AWS session with broad permissions for the single expected synthetic send. The live check used the publisher functions directly with a guarded sender. The full Preview CLI was tested offline.

**Before unattended operation.** Use a dedicated database identity and temporary AWS credentials restricted to [sqs:SendMessage](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-api-permissions-reference.html) on the Preview source queue. The manual session is unsuitable for deployment. Give the consumer separate credentials. Test dead-letter handling separately. Recheck the 30-second queue visibility timeout against the worker's 60-second database lease and add coordinated renewal before connecting live work.

### Repeat a controlled trial

Create a new synthetic pact with an eligible, committed `synthetic-v1` job. Ordinary uploads remain unenrolled. The local fixture disappears on exit and cannot be used for a live send. Use a dedicated authenticated AWS profile and configure the following variables in the publisher process only.

| Variable | Required value |
|---|---|
| `ANTE_PREVIEW_DATABASE_URL` | Dedicated persistent Preview PostgreSQL URI with a database name. The publisher does not fall back to `DATABASE_URL` or `TEST_DATABASE_URL`. |
| `ANTE_PREVIEW_SYNTHETIC_PACT_IDS` | Comma-separated numeric IDs of explicitly enrolled synthetic pacts. |
| `ANTE_PREVIEW_SQS_QUEUE_URL` | Copy the [queue URL](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-queue-message-identifiers.html) from SQS. Expected format is `https://sqs.us-east-2.amazonaws.com/123456789012/ante-preview-proof-review-v1` with the real account ID. |

### Read-only checks before sending

Confirm that the host and database in `ANTE_PREVIEW_DATABASE_URL` match the protected Preview deployment. Export it in the operator shell through your secret manager. These checks do not load the app's local database settings.

1. From the repository root, run `npm run db:verify-proof-schema`. It checks the migration ledger, both proof-review tables and the four named indexes in the public schema. If it fails, check the target and permissions before considering a migration. A successful check confirms object presence, not a complete comparison of every column and constraint.
2. With `ANTE_PREVIEW_SYNTHETIC_PACT_IDS` set, run `python -m proof_reader.backlog` from `services/proof-reader` using the project virtual environment. Check the number of due jobs and how long the oldest has been overdue. Repeat after a sweep to see whether the publisher is keeping up. A job waiting for its retry time is not yet due.

Neither check sends messages or needs AWS credentials. The backlog command exits successfully even when work is due. Read `due_unconfirmed` and `oldest_overdue_seconds` in its output. The age starts at the next scheduled attempt (`next_publish_at`). A failed send moves that time forward, so the count can briefly drop to zero during an outage. Check publisher errors and the expected job's `published_at` separately.

### Live Preview command

From `services/proof-reader`, the following command can send up to ten real queue messages and update matching Preview jobs. Leave the inline AI check disabled. Use plain `--once` for the isolated local simulation.

```sh
.venv/bin/python -m proof_reader --once --preview-sqs
```

A count of zero means no eligible job was confirmed. It does not verify SQS permissions. For a successful trial, check the expected job's `published_at` in Preview and confirm the publisher left `attempt_count` unchanged. If access is denied, stop and verify the profile, queue and permissions before retrying.

Keep the publisher off between trials. Avoid continuous polling because it can prevent [Neon from scaling to zero](https://neon.com/docs/introduction/scale-to-zero). Hosting, wake-ups and automated recovery remain open. No timer or EC2 instance was needed for this rehearsal.

**Next:** run the [local worker rehearsal](proof-review-contract.md#local-worker-rehearsal). A confirmed send only establishes that SQS accepted the job ID.
