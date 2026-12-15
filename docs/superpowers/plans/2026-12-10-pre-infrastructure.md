# Ante Pre-Infrastructure Workflow

**Goal.** Prove that two friends can create a private pact, submit proof through Ante, and review each other’s work using the same database engine the hosted app will use.

**Scope.** Prepare the existing Next.js app for a small invite-only pilot. Run the first complete workflow locally. The infrastructure phase takes the verified app and sets up hosting, a managed database, and any external services the pilot needs. The [product context](../../../PRODUCT.md) and [roadmap](../../../README.md#roadmap) describe the broader product.

## Database recommendation

**Use PostgreSQL for local testing and the hosted app.** The earlier pilot used a SQLite file on the Next.js host. PostgreSQL gives the app and a future proof-analysis worker shared database access from separate hosts. SQLite allows one writer at a time and its current WAL setup requires the processes accessing the file to share a host. PostgreSQL supplies a client/server connection and transaction isolation for concurrent access. It also adds database setup, connection management, and backups. [SQLite WAL guide](https://sqlite.org/wal.html) · [PostgreSQL concurrency guide](https://www.postgresql.org/docs/current/mvcc-intro.html)

Make the switch locally after verifying the current flow. Keep a consistent SQLite backup if it contains accounts or submissions worth preserving. In that case, rehearse a one-time import into a disposable PostgreSQL database. A fresh database is enough if the existing data is disposable development data.

## 1. Verify the current workspace

- [ ] Run `npm ci`, `npm run build`, and `npm run typecheck`. Run the app with a fresh test database using `LOCKEDIN_DATA_DIR`.
- [ ] With two test accounts, create a pact, join by invite, submit a written proof and an image, and review a peer’s proof. Restart the app and verify that the history and reviews are still visible.
- [ ] Confirm a new account sees an empty workspace. Verify that the proof author cannot review their own submission and that an account outside the pact cannot view its history or images.

**Done when** the existing flow is reproducible from a clean checkout and the database foundation can be reviewed as its own change.

## 2. Show today’s check-ins for each pact

The pilot flow is create a pact → invite a friend → submit proof → review a peer → see everyone’s progress. The workspace overview gives friends a shared place to see who has checked in and whose proof is awaiting review.

- [x] The database builder returns every member of each pact the viewer belongs to, including members with zero proofs. Put the viewer first and use the existing member labels without exposing email addresses.
- [x] Group each proof by its server-recorded submission date in Pacific time. Return separate counts for awaiting review, approved, and rejected proofs. A review the following day belongs to the original submission day.
- [x] The UI builder displays the roster below each pact’s existing actions. Show “No check-in yet” when all three counts are zero. Use the server’s date for the displayed counts.
- [x] Verify that an outsider cannot see the pact’s roster or attachments, that members can review each other’s proofs, and that the roster works on a phone.

**Done when** two friends see the same activity in their shared pact and a review updates the appropriate member’s counts. The first slice shipped on SQLite with the single-peer review rule. Daily completion is defined in the next stage.

## 3. Agree on the pilot rules

- [x] **Scheduled days and cutoff.** Use the pact's timezone, with Pacific time as the pilot default. The full 11:59 PM minute belongs to the current day. Server-recorded submissions before local midnight count toward that day. A scheduled day with no timely submission is **Missed**.
- [x] **Completion.** One clear AI pass or approval from one other pact member completes the original scheduled day. Approval can arrive after midnight. Multiple approvals or retries count as one completed day per pact member.
- [x] **Flagged and rejected proofs.** A timely submission starts **Pending**. An AI flag moves the proof to **Needs review**. An unavailable AI check leaves it pending and sends it to peer review. A peer rejection marks the proof **Rejected** and includes a reason.
- [x] **Resubmission and clarification.** Members can resubmit before midnight. During the 24 hours after cutoff, they can clarify the original proof and ask for another peer review. A fresh capture submitted after midnight is eligible for the new day.
- [x] **Review expiry and streaks.** Keep the streak pending while a timely proof can still qualify. At the end of the review window, if every timely proof was rejected, mark the day **Not completed**. If a timely proof is still awaiting a decision and none has qualified, mark the day **Unverified** with zero streak credit. **Missed** and **Not completed** end the streak. **Unverified** days preserve the prior streak without increasing it.
- [x] **First check-in.** New pacts start on their first full local day. Each member’s first check-in is due on the next scheduled day after joining. Existing pacts retain their original end date and begin scoring prospectively. Off-schedule proofs remain available in history as practice.

**Done when** the rules cover membership start, cutoff, approval, rejection, and review expiry.

## 4. Move persistence to local PostgreSQL

- [x] Add versioned PostgreSQL migrations for accounts, Google account links, sessions, pacts, memberships, rate limits, proofs, and reviews. Use a server-only `DATABASE_URL` and document how to create a fresh local database and run migrations. Keep existing image handling for the first parity check.
- [x] Port the queries in account and pact actions, the workspace page, and the proof image route. Preserve unique invite codes, atomic pact creation and membership, membership-scoped reads, and peer-only review. Check that concurrent joins stay idempotent and concurrent review requests respect the chosen review rule.
- [x] If importing existing data, preserve row IDs, relationships, timestamps, and proof attachments. Verify row counts, representative attachments, sign-in by email and password, and Google account links on a copy. Document how to return to the SQLite backup if a cutover is abandoned before PostgreSQL accepts new writes.

**Done when** a fresh PostgreSQL database can run the same two-account checks and a restart preserves the results. Use PostgreSQL for subsequent integration tests so they exercise the hosted database’s SQL and constraints.

## 5. Add in-app proof capture

- [x] Add **Take photo**, **Record time-lapse**, and supported desktop **Record screen** actions with a preview and retake flow. Keep photo uploads available through **Choose photo**.
- [x] Require one photo or video for new proofs and accept an optional note. Preserve existing written and image submissions in history.
- [x] Store proof media privately in PostgreSQL for the local pilot. Each new proof references exactly one `image_key` or `video_key`, with its `media_content_type` and a server submission timestamp. Make retries of the same submission idempotent.
- [x] Verify the proof detail screen shows photos and plays videos, with attachment access limited to pact members. Cover phone and computer layouts, denied camera access, retakes, and concurrent retries.

Browser checks used Chromium with a simulated camera and screen source at desktop and phone sizes. Native permissions and playback on physical phones remain to be verified.

**Done when** friends can submit and review camera photos, uploaded photos, time-lapses, and supported screen recordings using local PostgreSQL.

## 6. Apply the pilot rules and replay the flow

- [x] Apply the approved daily target, timezone, cutoff, and review window to submissions and the pact overview. Cover a normal day and a daylight-saving transition.
- [x] Submit one proof just before midnight and another at midnight. Approve the first the next day and verify it completes the original day. Retry the submission and verify the completed-day count stays at one.
- [x] Exercise an AI pass, an AI flag followed by a peer approval, and an unavailable AI check. Verify that a peer rejection records a reason and that a clarification can return the original proof to review within the window.
- [x] Check the final status and streak for days with no timely submission, all timely proofs rejected, and review still pending at expiry.
- [x] Replay the flow on a phone-sized screen, including invite entry, photo and time-lapse capture, submission history, and review feedback.

PostgreSQL integration tests covered the cutoff and review expiry. Two test accounts used a fresh PostgreSQL schema in Chromium at phone and desktop sizes. Capture used a simulated camera, and the OpenAI Responses endpoint was stubbed for pass, flag, and failure. The flow also passed after an app restart.

**Done when** the displayed progress matches the recorded rules and the two-account flow works from a fresh database.

## 7. Hand off to infrastructure

Use Vercel for Ante’s first hosted deployment. The goal is to get the app running and verify the full two-account flow over HTTPS.

[Implementation plan for private proof storage and the hosted friends pilot](2026-12-11-proof-storage-and-friends-pilot.md)

- [x] Record the required configuration, migration command, and smoke-test steps. Capture the expected behavior for an expired session, a request from outside a pact, and a retry of the same proof. [Vercel pilot setup](../../vercel-pilot-setup.md)
- [x] Connect hosted PostgreSQL to Vercel Preview, apply the migrations, and verify email sign-up and pact membership with two synthetic accounts.
- [x] List the hosting requirements for the pilot. Include a managed PostgreSQL instance, server-side secrets, a connection limit sized for the runtime, a migration step, and a backup and restore check before storing pilot data. Keep app hosting and database access in the same region where practical. [PostgreSQL backup and restore](https://www.postgresql.org/docs/current/backup.html)
- [x] Configure private object storage for photos and video. Verify that membership controls access to both formats. Schedule background proof analysis as follow-up work.

**Ready for infrastructure when** a fresh database can be set up from the documented steps and two friends can complete the invite, in-app capture, and review flow on PostgreSQL, including the cutoff and access checks.

Stage 7 remains open until the remaining [pilot checks](../../vercel-pilot-setup.md#decisions-before-invitations) and hosted connection and recovery checks pass.

### Follow-up hosting comparison

Once the Vercel deployment is working, run the same version of Ante in a managed Linux container. Use the same region, PostgreSQL setup, and proof storage where possible. From a phone, compare the time to confirm a saved proof, the time to start video playback, and the rate of failed submissions after idle time and during a rush of check-ins near the pact deadline. Weigh the results alongside cost, upkeep, and flexibility for future video processing before deciding where to host Ante long term.
