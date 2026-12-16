# Phase 2 · Build the Python SQS publisher

[Infrastructure roadmap](superpowers/plans/2026-12-13-proof-reader-infrastructure.md) · [Database and message contract](proof-review-contract.md) · Batch publishing tested locally, December 15, 2026

**Save a synthetic proof once and recover from an SQS outage without asking the author to resubmit.** At the end, PostgreSQL should hold one proof, one job with a recorded SQS confirmation, and zero AI attempts. A friend can review the proof throughout.

## 1. Know where your code runs

```text
Vercel · Next.js / TypeScript
   │  validate the capture and save the proof, media link and eligible job
   ▼
PostgreSQL · proof_review_jobs ── commit ──→ Vercel returns “saved”
   ↕  reserve work, release locks and record confirmation
   │
Python publisher · local first, then Linux on EC2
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
- [ ] Add `proof_reader/sqs.py` and Boto3. Reuse one SQS client. Submit `QueueUrl` and `MessageBody` through [send_message](https://docs.aws.amazon.com/boto3/latest/reference/services/sqs/client/send_message.html). Check `MessageId`. Bound [timeouts and SDK retries](https://docs.aws.amazon.com/botocore/latest/reference/config.html) so a normal send finishes before the reservation is due again. Use [Stubber](https://docs.aws.amazon.com/botocore/latest/reference/stubber.html) to verify arguments and failure handling offline.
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

## 6. Rehearse on protected Preview later

- [ ] Verify migration 008 on the intended database. Use dedicated private, encrypted Standard queues in Ohio, `ante-preview-proof-review-v1` and its `-dlq`. A dead-letter queue catches repeated consumer failures. Monitor overdue database rows separately because a failed send may never reach SQS.
- [ ] Use a narrowly scoped database role and temporary AWS credentials. For an SQS-managed encryption key, grant [sqs:SendMessage](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-api-permissions-reference.html) on the Preview queue. The publisher has no need to read S3, receive messages or call a model. [Processes sharing an EC2 instance role share its permissions](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2.html). Plan separate credential boundaries before adding a worker with media access.
- [ ] Start manually on the planned Ubuntu host. Then try a Linux timer every 30 seconds **during a scheduled synthetic trial only**. Avoid concurrent timer runs. Measure save-to-confirmation time, oldest overdue job, failures, sweep heartbeat and Neon compute time. Frequent queries can prevent [Neon from scaling to zero](https://neon.com/docs/introduction/scale-to-zero). Decide the always-on schedule from those measurements.
- [ ] Disable the timer and publisher switch. Verify that proof saves and friend reviews still work. Restart, recheck eligibility and recover pending jobs. Do not enable real media, AI credit or historical backfills.

**Phase 3 starts with the Python consumer.** Receiving, claiming, decoding media and calling a model belong to later work. A Phase 2 send confirms only that SQS accepted a job ID.
