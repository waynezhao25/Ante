# Ante

**A web app that holds friend groups accountable for good habits: show proof every day, or pay up.**

> In Ante, a **pact** is one group commitment: a set of friends, a habit rule, a length, and a penalty.

Ante lets a group of friends commit to a daily habit, submit proof each day, and have that proof checked by an AI assistant and approved by the rest of the group. Anyone who misses a day owes the agreed penalty. The app never holds money. It keeps score, and friends pay each other directly.

LeetCode practice is an example pact. Friends can also set a check-in target for another habit.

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

In **My pacts**, select your avatar to open your profile. Click your photo, the pencil by your username, or your bio to edit in place. People who share a pact can open each other’s profiles from the member list.

To create a profile post, open one of your proofs in **Submission history** and select **Add to profile**. Posts appear in a gallery. Open a tile to view the proof and its visibility options. Each post starts **Private**, visible only to you. Select **Public** to let anyone with your profile link see the post and your profile. You can switch a post back to **Private** at any time. Pact members continue to use submission history for peer review.

Open **My pacts**, then choose **Submit proof**. Take a photo, upload a photo, record a camera time-lapse, or record your screen on a supported desktop browser. Preview one attachment, add an optional note, and submit it for a pact member to review. One peer decision completes a review, and a revision requires feedback.

The local pilot stores proof media in PostgreSQL and serves it only to members of the associated pact. It accepts JPEG, PNG, and WebP photos up to 5 MiB and WebM or MP4 captures up to 12 MiB. Existing text and image proofs remain in history. Camera and screen capture use browser permissions and require localhost or HTTPS. In the camera preview, **Switch camera** changes the lens when another camera is available, and **Mirror image** flips both the preview and the saved proof horizontally. A camera time-lapse samples up to two minutes of work and plays back about eight times faster. Screen clips run for up to 30 seconds. Both recording modes are silent.

---

## Why

Most people already know which habits they want to build. What's hard is sticking with them. Streak apps are easy to ignore because missing a day costs nothing and nobody notices.

Ante adds two kinds of pressure:

1. **Social accountability.** Your friends see your proof every day, or see that it's missing.
2. **Something at stake.** Before the pact starts, everyone agrees on a penalty, such as $5 per missed day. Owing your friends money in front of the whole group is a strong motivator.

This project started with a group of friends who wanted to keep each other consistent on LeetCode.

---

## Planned pact workflow

1. **Create a pact.** One person sets up the pact and invites friends by link. The pact defines:
   - the **rule** (e.g. *one approved coding-practice check-in per day*)
   - the **length** (e.g. 30 days)
   - the **daily cutoff** and timezone
   - the **penalty** (e.g. $5 per missed day) and **where it goes** (split among players who complete the pact, or into a group fund)
2. **Submit proof in Ante.** Take a photo of handwritten code or a LeetCode solution, upload an existing photo, record a camera time-lapse while you work, or capture a short screen recording on a supported desktop browser. Preview the attachment and retake or replace it before sending it to your pact.
3. **AI analysis.** An AI assistant summarizes the captured work and flags evidence that may need a closer look.
4. **Peer approval.** The other players in the pact review the proof, with the AI summary next to it, and approve or reject it.
5. **Submission deadline and later results.** The server records when proof was submitted and assigns it to a pact day. Reviews can finish after the cutoff. Once reviews are resolved, the day is evaluated using the number of approved proofs submitted on time.
6. **Settle up.** When the pact ends, Ante calculates who owes whom and generates payment links (e.g. Venmo). Recipients confirm when they've been paid.

---

## Core principles

- **Friends only.** Ante relies on trust between people who know each other. There are no public or stranger pacts, because strangers have no reason to pay up.
- **No real betting.** Ante does not hold, pool, or transfer money. Stakes work on the honor system and are settled directly between friends.
- **Proof of work.** Members can take or upload a photo, record a camera time-lapse, or capture their screen. Pact members can revisit the attachment when reviewing a check-in.
- **AI assists, humans decide.** The AI summarizes and flags proofs so they're quick to review. Other players make the final call.

---

## Proof verification

### AI assistant

The planned AI worker sends photos or selected video frames to a hosted, vision-capable model. An example response for a photo of a solution follows.

```json
{
  "proofType": "photo",
  "approachSummary": "Single-pass hash map storing complement → index",
  "complexity": "O(n) time, O(n) space",
  "looksCorrect": true,
  "flags": [],
  "verdict": "likely_valid"
}
```

The AI reads visible work from photos or video frames, summarizes the approach where it can, and flags unclear or off-topic evidence. Verdicts are `likely_valid`, `needs_attention`, or `invalid`.

### Peer review

- Every proof needs approval from the other players in the pact.
- A rejection must include a reason.
- The AI summary sits next to the proof, so reviewing takes seconds.
- Proofs must be **submitted** before the daily cutoff (server timestamp). AI analysis and peer review may finish afterward; a timely submission does not fail simply because review is still pending.
- Keep submission history by player and pact day, including the captured photo or video, server timestamp, AI analysis, review decision, and current status. Pact members can revisit submissions and review pending proofs after the cutoff.
- Review-window length and the handling of unresolved reviews remain open decisions, separate from the submission deadline.

### Anti-cheat

- **One check-in per capture.** Retrying the same submission should preserve a single proof.
- **Reused captures.** Planned similarity checks flag photos or video frames that closely match prior evidence.
- **Human backstop.** Reviewers can reject anything that looks off. We don't use AI-text detectors, because they're unreliable and produce false accusations.

---

## MVP scope

**In scope**
- Mobile-friendly web app for camera capture and review
- Friend-group pacts with invite links
- Count-based rules using approved check-ins per day
- One photo or video for each new proof, with camera capture, photo upload, and supported desktop screen recording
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
| File storage | Private PostgreSQL media for the local pilot, with private AWS S3 planned for hosting |
| Background jobs | AWS SQS + Lambda (or Inngest) |
| AI | Hosted vision LLM API with structured output, plus an embeddings API |
| Validation | zod |
| Notifications | Web push + email (e.g. Resend) |

### Proof pipeline

```
Camera, photo upload, or screen capture → preview → member submits proof
Attachment and proof saved together in PostgreSQL → peer review
When AI is enabled, proof creation enqueues analysis before peer review

Worker:
  1. Load the photo or sample frames from the time-lapse
  2. Call LLM API with system prompt + proof + JSON schema
  3. Validate response with zod (retry once on failure)
  4. Check for reused evidence
  5. Set status → pending_review; notify other players

Scheduled jobs:
  - Close review windows
  - At the pact's cutoff, close that day's submission period; retain submissions for later review
  - After review resolution, evaluate each player's day using timely submissions
  - Write ledger entries only for finalized failed days
```

### Data model (draft)

The pilot schema connects accounts, pacts, and peer reviews to proof captured in Ante. [Ante pilot ERD](https://www.figma.com/board/TceMtGarpzna1GmCR537IE?node-id=1-160)

| Table | Purpose |
|---|---|
| `users` | Accounts |
| `profiles` | Optional profile per account with a unique lowercase username, bio, and photo |
| `profile_posts` | Proofs the author chooses to add to their profile, with per-post visibility and posting time |
| `pacts` | Pact settings: length, cutoff, timezone, penalty, payout mode |
| `pact_members` | Who's in which pact |
| `rules` | Rule definitions stored as JSON (metric, threshold, period, filters) |
| `proofs` | Check-in title, optional explanation, exactly one of `image_key` or `video_key`, `media_content_type`, and server `submitted_at` |
| `proof_media` | Private photo and video bytes for the local PostgreSQL pilot |
| `ai_analyses` | Raw + parsed AI output, verdict, flags, embedding |
| `reviews` | Approve/reject decisions with reasons |
| `day_results` | Final pass/fail per player per day after review resolution; no final result required at cutoff |
| `ledger_entries` | Penalties owed |
| `settlements` | Payments between players and their confirmation status |

New proofs enter `pending_review`. When AI analysis is enabled, they pass through `analyzing` first. A peer review resolves the proof as `approved` or `rejected`.

---

## Roadmap

1. **Foundation** covers auth, pact creation, invites, member profiles, photo uploads, and in-app photo, time-lapse, and desktop screen capture.
2. **Accountability loop:** submission history, peer review, review windows, daily evaluation after review resolution, streaks
3. **Stakes:** ledger, settle-up with payment links, payment confirmation, notifications, duplicate detection
4. **Productivity profiles.** Members choose which proofs and time-lapses to post, with private and public visibility per post.
5. **Beyond the MVP:**
   - AI follow-up questions when an explanation is thin
   - Solo pacts with a friend acting as referee
   - Time-based rules
   - Other habits (gym, reading, language practice) using the same proof → review → ledger loop

---

## Open questions

- **Players who don't review:** if not enough players vote before the review window closes, does the AI verdict stand, or does the proof stay pending?
- **Approval threshold:** a majority of the other players, or a fixed number?
- **Review window length** determines how long pending submissions can be reviewed after submission. The daily cutoff closes submissions.
- **Capture limits** include supported formats, recording length, time-lapse speed, and retention.
- **Unpaid debts:** what happens when someone doesn't pay, beyond being blocked from joining new pacts until they settle?
