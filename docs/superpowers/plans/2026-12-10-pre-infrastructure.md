# Ante Pre-Infrastructure Workflow

**Goal.** Prove that two friends can create a private pact, submit work, and review each other’s proofs using the same database engine the hosted app will use.

**Scope.** Prepare the existing Next.js app for a small invite-only pilot. Run the first complete workflow locally. The infrastructure phase takes the verified app and sets up hosting, a managed database, and any external services the pilot needs. The [product context](../../../PRODUCT.md) and [roadmap](../../../README.md#roadmap) describe the broader product.

## Database recommendation

**Use PostgreSQL for the hosted app and for local integration testing.** The README already lists it as the target. The current app uses a SQLite file on the same host as Next.js. That is a straightforward setup for one app instance with a persistent disk. PostgreSQL is a better fit when the web app and a future proof-analysis worker need shared access from separate hosts. SQLite allows one writer at a time and its current WAL setup requires the processes accessing the file to share a host. PostgreSQL supplies a client/server connection and transaction isolation for concurrent access. It also adds database setup, connection management, and backups. [SQLite WAL guide](https://sqlite.org/wal.html) · [PostgreSQL concurrency guide](https://www.postgresql.org/docs/current/mvcc-intro.html)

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

**Done when** two friends see the same activity in their shared pact and a review updates the appropriate member’s counts. This first slice uses the current SQLite setup and single-peer review rule. Daily completion is defined in the next stage.

## 3. Agree on the pilot rules

- [ ] Record the daily target, pact timezone, cutoff, and when a new member begins participating. The workspace currently displays Pacific dates and a count of submissions. Use the server-recorded submission time to assign each proof to a pact day.
- [ ] Confirm whether the pilot keeps the current one-peer decision rule. The current schema permits one review per proof. Decide how review expiry should work and keep a timely proof visibly pending while it awaits a decision.
- [ ] Define progress using distinct approved problem numbers. Check what the workspace should show for submitted, pending, approved, rejected, and missed days. Start with the daily LeetCode flow and keep the existing create and join paths working.

**Done when** the rules cover a submission at the cutoff, duplicate problems, and a peer reviewing an on-time submission the following day.

## 4. Move persistence to local PostgreSQL

- [ ] Add versioned PostgreSQL migrations for accounts, sessions, pacts, memberships, rate limits, proofs, and reviews. Use a server-only `DATABASE_URL` and document how to create a fresh local database and run migrations. Keep existing image handling for the first parity check.
- [ ] Port the queries in account and pact actions, the workspace page, and the proof image route. Preserve unique invite codes, atomic pact creation and membership, proof deduplication, membership-scoped reads, and peer-only review. Check that concurrent joins stay idempotent and concurrent review requests respect the chosen review rule.
- [ ] If importing existing data, preserve row IDs, relationships, timestamps, and proof attachments. Verify row counts, representative attachments, and sign-in on a copy. Document how to return to the SQLite backup if a cutover is abandoned before PostgreSQL accepts new writes.

**Done when** a fresh PostgreSQL database can run the same two-account checks and a restart preserves the results. Use PostgreSQL for subsequent integration tests so they exercise the hosted database’s SQL and constraints.

## 5. Apply the pilot rules and replay the flow

- [ ] Use the agreed target, timezone, and cutoff in the submission action and pact overview. Cover a normal day and a daylight-saving transition for the configured timezone.
- [ ] Test a valid submission just before the cutoff and another at the cutoff. Review the first the following day and confirm it still counts toward the day it was submitted. Verify that pending proofs and duplicate problems do not add to the approved count.
- [ ] Replay the flow on a phone-sized screen, including invite entry, photo attachment, submission history, and review feedback.

**Done when** the displayed progress matches the recorded rules and the two-account flow works from a fresh database.

## 6. Hand off to infrastructure

- [ ] Record the required configuration, migration command, and smoke-test steps. Capture the expected behavior for an expired session, a request from outside a pact, and two attempts to submit the same problem.
- [ ] List the hosting requirements for the pilot. Include a managed PostgreSQL instance, server-side secrets, a connection limit sized for the runtime, a migration step, and a backup and restore check before storing pilot data. Keep app hosting and database access in the same region where practical. [PostgreSQL backup and restore](https://www.postgresql.org/docs/current/backup.html)
- [ ] Schedule object storage and background proof analysis as follow-up work. The pilot can validate photo submission with the current 1 MB limit and peer review first.

**Ready for infrastructure when** a fresh database can be set up from the documented steps and two friends can complete the invite, proof, and review flow on PostgreSQL, including the cutoff and access checks.
