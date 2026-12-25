# Ante AI proof reader infrastructure

Updated December 24, 2026 · Phase 3 verified locally · [Media rehearsal](../../proof-review-contract.md#rehearse-media-preparation) · [Phase 2 build guide](../../phase-2-python-publisher.md)

**Architecture.** Next.js on Vercel commits the proof and eligible job to PostgreSQL. A manually invoked Python publisher sends job IDs to SQS. A separate Python worker handles synthetic deliveries locally. Hosting, event triggers, model and inference hardware remain open.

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
    D[Python publisher] -->|Reserve and confirm| P
    P -->|Committed job IDs| D
    D -->|Job ID only| Q[Amazon SQS]
    Q -.->|Live receiving pending| W[Python worker]
    Q -->|Repeated failures| F[Dead-letter queue]
    W -->|Claim and recheck job| P
    S -.->|Worker tested with simulated storage| W
    W -->|Pact rule and selected images| M[Simulated reviewer]
    M -->|Proposed finding and frame numbers| W
    W -->|Validate, check for newer decisions| R[(Private analysis results in Postgres)]
```

The [Preview rehearsal](../../phase-2-python-publisher.md#6-rehearse-on-protected-preview) verified migration 008 and a synthetic send. The Python worker now processes generated captures locally. Its queue and object storage adapters have been tested offline. The hosted [finalization action](../../../app/pacts/actions.ts) checks the object before [accepting the submission](../../../app/database/proof-uploads.ts). Keep the [legacy inline reader](../../../app/database/proof-media.ts) disabled for shadow trials.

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

1. **Publish after the save.** Use the PostgreSQL job row as a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html). When invoked, the Python publisher checks for committed jobs and retries due sends. It can run independently of Vercel. Mark a send only after SQS acknowledges it. The member can leave as soon as the save commits.
2. **Send only the job ID.** The message is `{"job_id":"<uuid>"}`. Keep photos, recordings, signed links, account details and notes out of messages and logs. The worker looks up the job in PostgreSQL and checks access before reading the verified S3 object.
3. **Claim one job at a time initially.** [SQS Standard](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html) messages may repeat or arrive out of order. The [receiver](../../../services/proof-reader/proof_reader/receiver.py) requests one message per poll. The worker claims the job in PostgreSQL with a fresh token and an expiry, skips finished jobs and defers duplicates while another claim is active.
4. **Process and commit.** Release the database connection while FFmpeg prepares the images and the model evaluates them. For slow work, renew the claim and [SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). Recheck the claim, eligibility and review state under lock before committing a hidden result or recording a skip. Only then delete the message. If deletion fails, the next worker can see that the job is finished.
5. **Recover from failures.** On a transient failure, allow redelivery with backoff. A crash leaves the message available after the timeout and the job reclaimable after the lease expires. Cap attempts per job and isolate repeated delivery failures in a [dead-letter queue](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html). Alert on unsent jobs, queue age and dead letters. Investigate before replaying. Peer review stays available throughout.

## Hosting decision deferred

Use local PostgreSQL and a simulated reader during development. The [manual Preview rehearsal](../../phase-2-python-publisher.md#6-rehearse-on-protected-preview) used the existing queues. Keep schedules disabled between trial windows. No always-on host or GPU is required for the current milestone.

Benchmark the same staged captures on CPU and on-demand GPU before choosing a host. Include startup, processing, idle billing, transfer, recovery, database wake-ups and accuracy. Use the original submission time for daily credit regardless of latency. Measure 10 and 50 simultaneous submissions and rehearse interruption and recovery before automating the pilot.

## Implementation order

1. **Phase 1, local save path.** [The database contract](../../proof-review-contract.md) and migration 008 support one durable job per eligible proof, pipeline version and mode. The TypeScript save path defaults to no enrollment.
2. **[Phase 2, Python SQS publisher](../../phase-2-python-publisher.md).** Prove delivery and recovery against local PostgreSQL and a fake sender. Verify the Boto3 interface offline, then rehearse publishing synthetic IDs in Preview. Confirming a send creates zero analysis runs.
3. **Phase 3, verified locally.** The worker claims jobs, renews leases, handles duplicates, protects peer decisions and saves validated hidden results. [Run the rehearsal](../../proof-review-contract.md#rehearse-media-preparation) to exercise generated captures, FFmpeg and the simulated reviewer.
4. **Next, connect one model with synthetic data.** Choose the model and hosting route, then introduce a new pipeline version. Evaluate one clear rule, such as whether a recognizable coding problem and its accepted result are visible. A clip of typing alone may support practice while leaving a successful solve unclear. Measure accuracy, latency and cost before considering real media.
5. **Rehearse end-to-end analysis.** Run the publisher and worker with dedicated Preview queues. Check near-cutoff submissions, permissions, retries, outage recovery, logs and rollback. Disabling the worker should leave peer review fully usable.
6. **Decide separately on real proof and automatic credit.** Confirm processing permission, retention and deletion first. Require evidence from a hidden trial before allowing the application to apply any clear passes. Uncertain cases stay with friends.

Keep recording quality, storage classes, OCR, model training and historical media outside this milestone. The prior [model research](../../proof-reader-research.md) and [cost experiments](../../research/proof-costs.md) are references only.

## Local design check on December 13

The [isolated handoff rehearsal](../../research/proof-handoff.test.mjs) passed against local Postgres. It uses the repository's current reservation, finalization, peer review and workspace functions, with a temporary trigger to simulate writing the job. It creates a unique schema and removes it afterward. Three synthetic submissions finalized twice each produced three proofs and three jobs. Concurrent claim attempts never shared a job. A replacement worker finished a stalled job once, and the simulated recommendation left that proof pending. The test also rejected expired results, respected a peer's approval and preserved all original submission times and dates.

This demonstrates database behavior only. Media validation, cloud delivery, long-running workers and model inference are still outside the rehearsal. The injected job-insertion failure also rolled back the check-in. This highlights a design choice for the pilot. Keep the save transaction limited to local database writes and make every network call to the queue and model after commit. If the queue provider is down, retry delivery from Postgres. If the database transaction itself fails, show a retryable save error and reuse the submission ID.

Run from the repository root with Node 22.16 or newer, setting `TEST_DATABASE_URL` to the local `ante_test` database on port 55432.

```sh
node --experimental-strip-types --import ./scripts/test-register.mjs --test docs/research/proof-handoff.test.mjs
```
