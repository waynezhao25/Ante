# Ante AI proof reader infrastructure

Updated December 15, 2026 · Phase 1 implemented locally · [Phase 2 build guide](../../phase-2-python-publisher.md)

**Architecture.** Next.js on Vercel commits the proof and eligible job to PostgreSQL. A Python publisher on Linux in Amazon EC2 handles all SQS sends. A separate Python worker will consume messages and coordinate reviews. The instance size, runtime schedule, model and inference provider remain open.

**First goal.** A member can save a check-in and immediately hand it to a friend for review. The AI can independently assess the same evidence later. An outage, a retry or a late answer must leave the original submission time and the friend's decision intact.

## One check-in, two paths

```mermaid
flowchart TD
    B[Phone or computer] -->|Request upload permission| A[Next.js on Vercel]
    A -->|Short-lived upload URL| B
    B -->|Media bytes| S[(Private S3)]
    B -->|Finish submission| A
    S -->|File validation and blank check| A
    A -->|Save proof and eligible job together| P[(Postgres)]
    A -->|Confirm after commit| B
    P -->|Visible proof| H[Friend reviews in Ante]
    H -->|Official decision| P
    D[Python publisher on Amazon EC2] -->|Reserve and confirm| P
    P -->|Committed job IDs| D
    D -->|Job ID only| Q[Amazon SQS]
    Q -->|Long polling| W[Python worker on Amazon EC2]
    Q -->|Repeated failures| F[Dead-letter queue]
    W -->|Claim and recheck job| P
    S -->|Read private object| W
    W -->|Pact rule and selected images| M[Chosen vision model]
    M -->|Proposed finding and frame numbers| W
    W -->|Validate, check for newer decisions| R[(Private analysis results in Postgres)]
```

The browser, app, S3, Postgres and peer path already exist. [Migration 008](../../../app/database/migrations/008-proof-review-jobs.sql) and the synthetic job insert exist locally. Publishing and analysis are planned. The hosted [finalization action](../../../app/pacts/actions.ts) checks the object before [accepting the submission](../../../app/database/proof-uploads.ts). The [current optional reader](../../../app/database/proof-media.ts) requires inline database bytes. It cannot read hosted S3 references. Keep the existing local AI switch off for shadow trials.

### What happens at 11:59 PM?

If Ante accepts the submission before midnight in the pact timezone, it belongs to that day. An upload that reaches S3 by itself has no credit. The server's accepted time governs. A worker response after midnight cannot move an accepted check-in to tomorrow.

- **If the worker is offline**, the job waits. Friends can see and review the proof. A saved proof and a completed day are distinct.
- **If a friend reviews first**, their decision stands. Stop unnecessary work and discard a late recommendation. Preserve clarification and reconsideration on the original proof.
- **If AI finishes first during the trial**, its result is hidden. A friend still decides. The analysis worker has no permission to edit check-ins, reviews, profiles or streaks.
- **After the 24-hour window following cutoff**, no new result can change that day's outcome. Follow the [existing pilot rules](2026-12-10-pre-infrastructure.md#3-agree-on-the-pilot-rules).

## Responsibilities

| Part | Responsibility | Failure rule |
| --- | --- | --- |
| Job record | In the same transaction that saves a new eligible proof, record one job per proof, pipeline version and review mode. Only intentionally enrolled synthetic examples qualify initially. | A retry finds the same proof. An aborted transaction leaves neither proof nor job. |
| Python publisher | Reserve eligible jobs in PostgreSQL and send only the job ID to SQS after commit. | Leave uncertain deliveries recoverable. A late acknowledgement must preserve the worker state. |
| Worker | Check eligibility, load the private media by ID, turn a photo or a few frames spanning the video into the model's input, then discard temporary files. Release database connections during decoding and inference. | Stop on deletion, withdrawal, peer review, clarification or deadline. Validate ownership and eligibility again before recording a result. |
| Model adapter | Give one selected provider a fixed rubric and numbered images. Validate the returned evidence category, reason code and cited frame numbers. | Treat timeouts, invalid responses and missing evidence as unavailable. Never silently send media to another provider. |
| Hidden result | Keep the model, version, timestamps, usage, sample positions and validated finding in a separate table. | Commit at most one result per job and reader configuration. A retry may still incur another inference charge. |

The Python worker is the orchestrator. It follows a fixed sequence. The model only answers a question about visible evidence. OpenRouter, if chosen, would connect the worker to a model. It would have no database credentials or bucket access.

## How Python and SQS work together

1. **Publish after the save.** Use the PostgreSQL job row as a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html). The Python publisher polls for committed jobs and retries due sends. It can run independently of Vercel. Mark a send only after SQS acknowledges it. The member can leave as soon as the save commits.
2. **Send only the job ID.** A proposed message is `{"job_id":"<uuid>"}`. Keep photos, recordings, signed links, account details and notes out of messages and logs. The worker looks up the job in PostgreSQL and checks access before reading the verified S3 object.
3. **Claim one job at a time initially.** Use [SQS Standard](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html) for independent checks. Messages may repeat or arrive out of order. The Python worker uses [long polling](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-short-and-long-polling.html) to wait for work. Claim the job in PostgreSQL with a fresh token and an expiry. Skip finished jobs and defer a duplicate while another claim is active.
4. **Process and commit.** Release the database connection while FFmpeg prepares the images and the model evaluates them. For slow work, renew the claim and [SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). Recheck the claim, eligibility and review state under lock before committing a hidden result or recording a skip. Only then delete the message. If deletion fails, the next worker can see that the job is finished.
5. **Recover from failures.** On a transient failure, allow redelivery with backoff. A crash leaves the message available after the timeout and the job reclaimable after the lease expires. Cap attempts per job and isolate repeated delivery failures in a [dead-letter queue](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html). Alert on unsent jobs, queue age and dead letters. Investigate before replaying. Peer review stays available throughout.

## EC2 trial and capacity decision

Start with **one Ubuntu EC2 instance in Ohio running one Python publisher**. Test a manual sweep before scheduling it. The future worker runs as a separate process and packages FFmpeg with Python. Neither needs a public endpoint. The publisher needs no media access. [EC2 processes share an instance role](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2.html), so plan separate credential boundaries before introducing a worker with S3 access.

For the first hosted test, run only during a scheduled session with synthetic proofs. Include disk, networking and compute in the monthly estimate against the $10 AWS budget target before choosing an always-on schedule.

**Revisit instance count after the AI worker is built.** Test the publisher and worker together on the same instance with 10 and 50 simultaneous synthetic submissions. Measure time from save to SQS confirmation, queue wait, review duration, CPU use and peak memory. Restart the worker during a job to verify recovery. Use those results to identify the source of any delays before deciding whether to add another instance.

## Implementation order

1. **Phase 1, local save path.** [The database contract](../../proof-review-contract.md) and migration 008 support one durable job per eligible proof, pipeline version and mode. The TypeScript save path defaults to no enrollment.
2. **[Phase 2, Python SQS publisher](../../phase-2-python-publisher.md).** Prove delivery and recovery against local PostgreSQL and a fake sender. Verify the Boto3 interface offline, then rehearse publishing synthetic IDs in Preview. Confirming a send creates zero analysis runs.
3. **Phase 3, Python worker.** Claim jobs, enforce leases, handle duplicates and protect peer decisions. Add private media readers, bounded FFmpeg extraction, a model interface and validated result storage. Test with generated media and a simulated model.
4. **Connect one model with synthetic data.** Evaluate one clear rule, such as whether a recognizable coding problem and its accepted result are visible. A clip of typing alone may support practice while leaving a successful solve unclear.
5. **Rehearse end-to-end analysis.** Run the publisher and worker with dedicated Preview queues. Check near-cutoff submissions, permissions, retries, outage recovery, logs and rollback. Disabling the worker should leave peer review fully usable.
6. **Decide separately on real proof and automatic credit.** Confirm processing permission, retention and deletion first. Require evidence from a hidden trial before allowing the application to apply any clear passes. Uncertain cases stay with friends.

Keep recording quality, storage classes, OCR, model training and historical media outside this milestone. The prior [model research](../../proof-reader-research.md) and [cost experiments](../../research/proof-costs.md) are references only.

### Local design check on December 13

The [isolated handoff rehearsal](../../research/proof-handoff.test.mjs) passed against local Postgres. It uses the repository's current reservation, finalization, peer review and workspace functions, with a temporary trigger to simulate writing the job. It creates a unique schema and removes it afterward. Three synthetic submissions finalized twice each produced three proofs and three jobs. Concurrent claim attempts never shared a job. A replacement worker finished a stalled job once, and the simulated recommendation left that proof pending. The test also rejected expired results, respected a peer's approval and preserved all original submission times and dates.

This demonstrates database behavior only. Media validation, cloud delivery, long-running workers and model inference are still outside the rehearsal. The injected job-insertion failure also rolled back the check-in. This highlights a design choice for the pilot. Keep the save transaction limited to local database writes and make every network call to the queue and model after commit. If the queue provider is down, retry delivery from Postgres. If the database transaction itself fails, show a retryable save error and reuse the submission ID.

Run from the repository root with Node 22.16 or newer, setting `TEST_DATABASE_URL` to the local `ante_test` database on port 55432.

```sh
node --experimental-strip-types --import ./scripts/test-register.mjs --test docs/research/proof-handoff.test.mjs
```
