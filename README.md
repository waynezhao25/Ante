# Ante

**A web app that holds friend groups accountable for good habits: show proof every day, or pay up.**

> In Ante, a **pact** is one group commitment: a set of friends, a habit rule, a length, and a penalty.

Ante lets a group of friends commit to a daily habit, submit proof each day, and have that proof checked by an AI assistant and approved by the rest of the group. Anyone who misses a day owes the agreed penalty. The app never holds money. It keeps score, and friends pay each other directly.

My pacts starts with LeetCode. Add a habit and set its daily check-in target to track it alongside LeetCode.

## Run Ante locally

Requires Node.js 22.16 or newer and a PostgreSQL database. The included Compose service runs PostgreSQL 17 on loopback with a persistent volume.

1. Copy `.env.example` to `.env.local` for a fresh setup. Generate a URL-safe password with `openssl rand -hex 24` and use it for both `ANTE_POSTGRES_PASSWORD` and the password in `DATABASE_URL`.
2. Set `DATABASE_URL` to `postgresql://ante:PASSWORD@127.0.0.1:55432/ante`, replacing `PASSWORD` with the generated value.
3. Start the database and apply migrations.

```sh
npm ci
docker compose --env-file .env.local up -d --wait
npm run db:migrate
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Run `npm run build` for a production build and `npm run typecheck` to check TypeScript. An existing PostgreSQL server can be used by setting `DATABASE_URL` and running the migrations.

### Import an existing SQLite workspace

Stop the previous SQLite-backed app so it cannot accept writes during the import. With the PostgreSQL schema migrated and the destination tables empty, run:

```sh
npm run db:import-sqlite -- .lockedin/accounts.db
```

Use the original file path if the previous app used `LOCKEDIN_DATA_DIR`. The importer opens SQLite read-only and copies accounts, Google links, sessions, pacts, memberships, proofs, image bytes, reviews, and rate-limit records in one PostgreSQL transaction. Keep the SQLite file and pre-migration revision for rollback until PostgreSQL starts accepting new writes.

### Google sign-in

Create an OAuth client of type **Web application** in Google Auth Platform. Add `http://127.0.0.1:3000/account/google/callback` to its authorized redirect URIs for local development. Add the accounts you’ll use to the test-user list if the Google app uses testing mode. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)

Fill in the Google client ID and secret in `.env.local`, then restart the app. For hosting, set `GOOGLE_REDIRECT_URI` to the public HTTPS callback URL and register that exact URL with Google.

**Sign in with Google** works from either sign-in or sign-up. If you already have a password account with the same email address, sign in with your password and choose **Link Google account** in My pacts to keep your existing memberships and history.

### Current workspace

Open the workspace from My pacts to submit a written check-in or a JPEG, PNG, or WebP image (up to 1 MB). Pact members can browse their shared history and review each other’s submissions. One peer decision completes a review, and a revision requires feedback.

Accounts, sessions, pacts, memberships, submissions, image attachments, and peer reviews use PostgreSQL. The current workspace stores JPEG, PNG, and WebP images in the database.

---

## Why

Most people already know which habits they want to build. What's hard is sticking with them. Streak apps are easy to ignore because missing a day costs nothing and nobody notices.

Ante adds two kinds of pressure:

1. **Social accountability.** Your friends see your proof every day, or see that it's missing.
2. **Something at stake.** Before the pact starts, everyone agrees on a penalty, such as $5 per missed day. Owing your friends money in front of the whole group is a strong motivator.

This project started with a group of friends who wanted to keep each other consistent on LeetCode.

---

## How it works

1. **Create a pact.** One person sets up the pact and invites friends by link. The pact defines:
   - the **rule** (e.g. *2 LeetCode problems per day*)
   - the **length** (e.g. 30 days)
   - the **daily cutoff** and timezone
   - the **penalty** (e.g. $5 per missed day) and **where it goes** (split among players who complete the pact, or into a group fund)
2. **Submit proof daily.** For each problem, a player uploads one of:
   - a photo of **handwritten notes**
   - a **screenshot or photo** of the solution
   - a **short written explanation** of the solution
3. **AI analysis.** An AI assistant reads the proof, works out which problem it's for, checks whether the work actually solves that problem, and logs it with a short summary and a verdict.
4. **Peer approval.** The other players in the pact review the proof, with the AI summary next to it, and approve or reject it.
5. **Submission deadline and later results.** The daily cutoff determines which submissions belong to that day; it does not require a pass/fail result. Submission history remains available for later review. Once reviews are resolved under the pact's review policy, the day is evaluated based on distinct approved problems submitted on time.
6. **Settle up.** When the pact ends, Ante calculates who owes whom and generates payment links (e.g. Venmo). Recipients confirm when they've been paid.

---

## Core principles

- **Friends only.** Ante relies on trust between people who know each other. There are no public or stranger pacts, because strangers have no reason to pay up.
- **No real betting.** Ante does not hold, pool, or transfer money. Stakes work on the honor system and are settled directly between friends.
- **No account linking.** Ante does not connect to LeetCode or any other platform. Players prove their work by uploading it.
- **AI assists, humans decide.** The AI summarizes and flags proofs so they're quick to review. Other players make the final call.

---

## Proof verification

### AI assistant

Ante calls a hosted, vision-capable LLM API. We don't train a model. For each proof, the API returns structured JSON:

```json
{
  "problem": { "name": "Two Sum", "number": 1, "confidence": 0.93 },
  "proofType": "handwritten_notes",
  "approachSummary": "Single-pass hash map storing complement → index",
  "complexity": "O(n) time, O(n) space",
  "looksCorrect": true,
  "flags": [],
  "verdict": "likely_valid"
}
```

Verdicts are `likely_valid`, `needs_attention`, or `invalid`. The AI handles:
- reading handwritten notes and screenshots
- figuring out which LeetCode problem the proof is for
- checking that the approach is correct and is more than a restatement of the problem
- flagging proofs that are thin, off-topic, or suspicious

### Peer review

- Every proof needs approval from the other players in the pact.
- A rejection must include a reason.
- The AI summary sits next to the proof, so reviewing takes seconds.
- Proofs must be **submitted** before the daily cutoff (server timestamp). AI analysis and peer review may finish afterward; a timely submission does not fail simply because review is still pending.
- Keep submission history by player and pact day, including original proof images/text, server timestamps, AI analyses, review decisions, and current review status. Friends can revisit submissions and review pending proofs after the cutoff.
- Review-window length and the handling of unresolved reviews remain open decisions, separate from the submission deadline.

### Anti-cheat

- **No double counting.** Each problem counts once per player per pact.
- **Reused images.** Perceptual hashing flags images that have been uploaded before.
- **Copied explanations.** Embedding similarity flags written explanations that closely match another player's proof for the same problem.
- **Human backstop.** Reviewers can reject anything that looks off. We don't use AI-text detectors, because they're unreliable and produce false accusations.

---

## MVP scope

**In scope**
- Web app (mobile-friendly, since most uploads will be phone photos)
- Friend-group pacts with invite links
- Count-based rules: *N distinct LeetCode problems per day*
- Proof upload: image(s) or written explanation
- AI analysis with structured output
- Peer approve/reject with a review window
- Persistent submission history for later review, daily pass/fail evaluation after review resolution, streaks, and a group feed
- Honor-system ledger with settle-up and payment links
- Notifications for proofs waiting for review and approaching cutoffs

**Out of scope (for now)**
- Holding or transferring real money
- Solo or public pacts
- LeetCode account integration
- Time-based rules (e.g. *30 minutes per day*)

---

## Tech stack

| Layer | Choice |
|---|---|
| Frontend + API | Next.js (App Router) + TypeScript |
| Auth | Email and password, plus Google OpenID Connect |
| Database | PostgreSQL with `pg` and versioned SQL migrations |
| File storage | AWS S3 with presigned uploads |
| Background jobs | AWS SQS + Lambda (or Inngest) |
| AI | Hosted vision LLM API with structured output, plus an embeddings API |
| Validation | zod |
| Notifications | Web push + email (e.g. Resend) |

### Proof pipeline

```
Client uploads proof → S3 (presigned URL)
POST /proofs → proof row created (status: analyzing) → job enqueued

Worker:
  1. Load image from S3 / proof text
  2. Call LLM API with system prompt + proof + JSON schema
  3. Validate response with zod (retry once on failure)
  4. Embed explanation → pgvector; run duplicate checks
  5. Set status → pending_review; notify other players

Scheduled jobs:
  - Close review windows
  - At the pact's cutoff, close that day's submission period; retain submissions for later review
  - After review resolution, evaluate each player's day using timely submissions
  - Write ledger entries only for finalized failed days
```

### Data model (draft)

| Table | Purpose |
|---|---|
| `users` | Accounts |
| `pacts` | Pact settings: length, cutoff, timezone, penalty, payout mode |
| `pact_members` | Who's in which pact |
| `rules` | Rule definitions stored as JSON (metric, threshold, period, filters) |
| `proofs` | Retained submission history: type, S3 keys, text, server `submitted_at`, `pact_day`, status, problem number |
| `ai_analyses` | Raw + parsed AI output, verdict, flags, embedding |
| `reviews` | Approve/reject decisions with reasons |
| `day_results` | Final pass/fail per player per day after review resolution; no final result required at cutoff |
| `ledger_entries` | Penalties owed |
| `settlements` | Payments between players and their confirmation status |

**Proof states:** `uploaded → analyzing → pending_review → approved | rejected` (with `ai_flagged` stored as a separate field on the proof)

---

## Roadmap

1. **Foundation:** auth, pact creation and invites, proof upload, AI analysis
2. **Accountability loop:** submission history, peer review, review windows, daily evaluation after review resolution, streaks
3. **Stakes:** ledger, settle-up with payment links, payment confirmation, notifications, duplicate detection
4. **Beyond the MVP:**
   - AI follow-up questions when an explanation is thin
   - Solo pacts with a friend acting as referee
   - Time-based rules
   - Other habits (gym, reading, language practice) using the same proof → review → ledger loop

---

## Open questions

- **Players who don't review:** if not enough players vote before the review window closes, does the AI verdict stand, or does the proof stay pending?
- **Approval threshold:** a majority of the other players, or a fixed number?
- **Review window length:** how long can pending submissions be reviewed after upload? The daily cutoff only closes submissions.
- **Unpaid debts:** what happens when someone doesn't pay, beyond being blocked from joining new pacts until they settle?
