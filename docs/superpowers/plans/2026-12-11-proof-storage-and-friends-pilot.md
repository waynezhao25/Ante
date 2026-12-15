# Private proof media and friends pilot implementation plan

**Goal.** Two friends can capture, submit, play and review a full-size proof on phones over HTTPS. An outsider can play only a post the author has made public.

**Latest pilot results.** The [December 13 readiness run](../../vercel-pilot-setup.md#december-13-2026-readiness-run) covers the local pool change, a protected 50-person test, and paired Neon and S3 recovery. Keep Stage 7 open for the remaining checks below.

**Starting point.** The protected Vercel Preview already uses Neon Free PostgreSQL in `iad1`. Migrations 001–005 and two-account email sign-up, pact creation, invite, and sign-in again passed. Keep the deployment protected and use synthetic data until these checks pass. [Stage 7](2026-12-10-pre-infrastructure.md#7-hand-off-to-infrastructure)

**Architecture.** Use one Next.js app and PostgreSQL for account, pact, proof, and review records. The browser transfers files directly to private object storage. This keeps 5 MiB photos and 12 MiB videos off the Vercel request and response path. Update the setup guide as the hosted checks pass. [Vercel Function limits](https://vercel.com/docs/functions/limitations) · [Pilot design constraints](../../pilot-design-constraints.md) · [Vercel setup guide](../../vercel-pilot-setup.md)

**Implementation workflow.** Use the Superpowers subagent-driven-development or executing-plans skill to implement and verify one task at a time.

## 1. Settle the hosted decisions

- [x] Use AWS S3 for hosted photo and video proof. Use `s3-ante-bucket` for the private pilot in US East (Ohio), `us-east-2`. Configure the S3 client for that bucket region. [AWS project regions](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html)
- [x] Confirm the AWS account for Ante and review expected storage, request, and data transfer charges for the pilot. Local schema and test work can begin independently. [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/)
- [x] Assign the [stable protected Preview](https://ante-preview-waynezhao25s-projects.vercel.app/) and verify Vercel Authentication, S3 CORS and the Google callback host.
- [ ] **Owner** — Approve who should be invited to the protected Preview.
- [x] Keep private recordings until the author deletes them, even after the pact ends.
- [ ] **Owner** — Confirm playback expiry (currently 60 seconds), backup retention and who handles deletion requests. A signed link grants access until it expires. A download already in progress may complete. [S3 signed link expiration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

## 2. Preserve existing data and prepare the database

- [x] Add migration `app/database/migrations/006-proof-objects.sql`. Make `proof_media.bytes` nullable, add a unique nullable `object_key`, require exactly one source and preserve the byte limit. Keep `image_key` and `video_key` as UUID foreign keys to that row. This keeps history, profile tiles, old inline images and local PostgreSQL uploads working without a backfill.
- [x] Add `proof_uploads` for pending uploads, unique by `(pact, author, submission_id)`, with a server-generated random key, expected type, size and expiry. A reservation has no pact day, review or streak credit. Keep the existing unique submission constraint on accepted proofs.
- [x] Extend `scripts/database.test.mjs` and the explicit migration list in `app/database/pact-workspace.test.ts`. On a disposable database, test fresh setup, upgrade from 005 with existing proofs, a second migration run, rejection of both/neither media sources and unchanged legacy reads. Run `DATABASE_URL="${TEST_DATABASE_URL:?Set a disposable local PostgreSQL URL}" npm run db:migrate` twice. Expect migrations 001–007 applied once.

## 3. Authorize, upload and finalize one proof

- [x] In `app/lib/proof-media.ts`, share metadata and byte-signature checks between local and hosted paths. Test JPEG, PNG and WebP through 5 MiB and WebM and MP4 through 12 MiB in `app/lib/proof-media.test.ts`. Reject empty files, files one byte over either limit, unsupported formats, invalid UUIDs, and invalid titles or notes. Preserve byte-based type detection for local uploads. For hosted finalization, test that the detected format matches the type recorded in the reservation.
- [x] Add `beginProofUpload(pact, submissionId, contentType, size)` and `finalizeProofUpload(pact, submissionId, title, explanation)` in `app/pacts/actions.ts`. Both resolve `account()` and check current membership. Both return an already accepted proof for the same author, pact and submission before requiring a live reservation. Derive the author, storage key, and submission time on the server.
- [x] In `app/database/proof-uploads.ts`, reserve or reuse the pending row. In a new server-only `app/pacts/proof-storage.ts`, sign a short-lived PUT for its exact key, size and type. Enforce a signed `If-None-Match: *` condition in the bucket policy and deny runtime deletion. Verify that a second PUT or omission of the condition fails during finalization and afterward. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
- [x] On finalize, inspect the reserved object’s actual length and read enough bytes to verify its format. Fail closed on missing, invalid or inconclusive data. Keep storage calls outside SQL transactions. Lock and recheck the same live reservation and membership, then atomically store the media reference and proof and consume the reservation. Reuse `storeCapturedProof` scheduling logic with server acceptance time and assessment `unavailable`. Return the existing proof on a concurrent replay. Revalidate `/pacts` on success.
- [x] In `app/components/proof-capture.tsx`, reuse `draft.id` and the preview across failures. PUT the file directly, then finalize. If upload success is uncertain, retry finalize first. A conditional PUT conflict also leads to verification. Refresh an expired upload grant for the same live reservation if the object is missing. A replacement file gets a new ID. Keep `saveProof` for local development only and block the byte path in hosted mode. Pass the mode through `app/pacts/page.tsx` and `app/workspace.tsx`.
- [x] Test that a live reservation can renew an expired upload URL on its original key. Verify that an expired reservation cannot produce a proof.
- [ ] Test interrupted PUT, successful PUT with lost response, lost finalize response, concurrent submits, expired session, wrong pact, and storage failure. Verify that cleanup catches an upload that started before expiry and finished after a cleanup pass. Expect zero partial proofs, one row and attachment per accepted submission and no duplicate credit. Test a reservation before midnight finalized at midnight, then a pre-midnight acceptance replayed and approved next day. Expect the midnight finalization to count for the new day and the replay to preserve the original day. Include a daylight-saving boundary.

## 4. Authorize every playback request

- [x] Update `readProofMedia` in `app/database/proof-media.ts` and `readPostMedia` in `app/database/profile-posts.ts` to return bytes or an object reference after their existing access checks. Include object rows in the profile query’s availability filter. Keep `app/proofs/image/route.ts` for legacy images.
- [x] In `app/proofs/media/route.ts` and `app/profile/posts/media/route.ts`, keep `proofMediaResponse` for stored bytes. For objects redirect to a fresh short-lived signed GET. Use private, no-store responses on both hops, serve the verified type and keep app URLs in page data. Test playback and seeking with `206` range responses. After expiry, reopen through the app route for a new authorization check.
- [x] Test both photos and videos. Original proof requires membership, with `404` for an outsider or expired session. A profile post starts owner-only, including against another pact member. While public, a visitor inside deployment protection can play the profile post without an Ante session. Confirm the pact name stays hidden and the original proof URL still returns `404` for an outsider. After switching back, new visitor requests fail immediately and a previously issued URL fails on a fresh request after expiry. Members retain original access.

**Initial storage checkpoint.** The latest camera and screen recording code now runs with the S3 transport in the local Ante checkout. The build and 21 tests passed. Local browser tests covered a 4.8 MB direct photo upload, camera and full-HD screen clips, retrying lost responses, scoped playback and seeking, and local PostgreSQL storage. Preview Neon has migrations 001–007. The local regression runs use a disposable PostgreSQL database.

## 5. Prepare and verify the protected Preview

The [protected S3 Preview](https://ante-preview-waynezhao25s-projects.vercel.app/) passed the hosted browser check with synthetic accounts. A large photo and a full-HD screen time-lapse went straight to private S3. A pact member could open both attachments and seek within the video. An outsider was denied. S3 rejected unsigned reads and an attempt to overwrite the accepted photo. The deployment uses Preview runtime overrides for storage. Use a stable protected hostname when configuring Google sign-in.

- [x] Verify the AWS identity and role scope, blocked public access, and exact-origin CORS. Test real S3 upload, authorized playback, a byte-range request, and outsider denial on the protected deployment.

- [x] Implement and locally verify cleanup of expired reservations. Claim expired rows before deletion, skip referenced objects, and test the race with finalize. Keep expired submission IDs terminal and recheck keys for late PUTs. [Cleanup runbook](../../vercel-pilot-setup.md#clean-up-abandoned-proof-uploads)
- [x] Apply migration 007 to Preview, provision the separate cleanup operator role, and rehearse a dry run and cleanup using one exact synthetic S3 key and a disposable PostgreSQL schema.
- [x] Configure Preview-only Google credentials and the stable protected hostname.
- [x] Register the exact protected Preview callback with the existing Google web OAuth client and confirm Google accepts it.
- [ ] Complete a real Google sign-up with a new email in the protected Preview. Start and finish on the stable host so the state cookie reaches the callback.
- [x] In `app/database/postgres.ts`, set the pool maximum from the provider’s connection budget, expected concurrent instances and headroom for migrations and recovery. Use pooled runtime connections and the direct migration connection. Verify backups and restore synthetic records into a separate database. Recover a sample file separately and verify its reference, review and permissions. Keep the database backup and object recovery procedure together in the setup guide.
- [ ] Confirm the managed Neon restore window, independent object backup policy and how deleted recordings stay deleted after a restore. Recheck the four-client limit after its Preview deployment.
- [x] Run `npm run typecheck`, `npm run build` and the media, migration, schedule and workspace tests with a disposable `TEST_DATABASE_URL`. Record the runnable TypeScript test command with the setup instructions. Verify zero skipped PostgreSQL tests. Migrate Preview before enabling object writes. If rollout fails, pause new uploads and keep the dual reader and existing files available.

## 6. Verify the friends pilot before inviting anyone

- [x] Rehearse the hosted two-account proof flow in a phone-sized browser. Verify simulated camera denial and recovery, blank-clip rejection and retake, direct S3 upload, peer playback and seeking, and approval and feedback after reload.
- [ ] On physical phones, test camera denial and recovery, photo and time-lapse capture, a blank clip retake error, slow or interrupted upload, playback and seeking from the second account. Also test desktop screen capture and full-size fixtures. Confirm only metadata passes through Vercel on submission and playback. Use synthetic work with no sensitive screen content.
- [x] On a scheduled test day, verify membership, rejection with a reason, clarification and peer reconsideration within 24 hours of cutoff. Verify self-review and outsider restrictions.
- [ ] Repeat the visibility checks and confirm persistence after redeploy.
- [x] On isolated Neon with the four-client pool, finalize ten check-ins before the test cutoff and 50 after it. On the existing protected Preview with its previous pool settings, verify 50 simultaneous photo submissions before cutoff, all 50 retries and 50 playback reads. [Results and limitations](../../vercel-pilot-setup.md#december-13-2026-readiness-run)
- [ ] Repeat 10 and 50 check-ins near cutoff after the four-client cap reaches Preview. Expect one accepted proof per successful submission, the correct pact day, and zero duplicate credits or exhausted database connections. Record save time, playback start, failures, slow queries, pool use, stored bytes, and transfer cost. Log IDs and timings while keeping signed URLs, credentials, and proof contents private. Record the tested revision, devices, restore result and remaining issues in the setup guide. Mark Stage 7 complete only after the checks pass. **Owner** approves the invitation list and launch.

## Later proof review

- [ ] Add a background AI review for saved proof. Sample frames across the clip and assess whether the visible work supports the pact. Flag unrelated content or unclear evidence for peer review, and keep the original submission time and review window. A dark or static scene can still show valid work.
- [ ] Keep durable AI jobs and video processing separate from the upload request.

**Later hosting comparison.** Once Vercel works, compare the same revision on a managed Linux container using the same region, database and storage where possible. Compare idle and cutoff-burst phone results, upkeep and cost. Decide on reporting and operator removal before wider public sharing.
