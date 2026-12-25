# Ante

**A web app for friends to build habits together, share proof, and stay consistent.**

> In Ante, friends make a **pact** by agreeing on a habit, a schedule, and an optional make-up task.

Friends commit to a habit, submit proof, and review each other’s check-ins. Ante records progress toward the pact’s goal. Planned make-up tracking gives members a way to follow through after a missed check-in.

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

### Test the pilot

Set `TEST_DATABASE_URL` in the shell to a disposable PostgreSQL database, install FFmpeg, and run `npm test`. The command includes the TypeScript and database integration suites. [Clean setup and verification](docs/vercel-pilot-setup.md#running-the-regression-suite)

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

Open **My pacts**, then choose **Submit proof**. Use **Take photo**, **Camera time-lapse**, or **Screen time-lapse** on a supported desktop browser. Preview the capture, add an optional note, and save it. The file picker is available only for profile pictures. Today’s check-ins show each member’s day status, streak, and missed-day count. Rejections include feedback in Submission history.

The local pilot stores proof media in PostgreSQL and serves it only to members of the associated pact. New submissions require a capture mode that matches a JPEG photo up to 5 MiB or a WebM or MP4 recording up to 12 MiB. This checks the capture format. It cannot prove that the media was recorded live. Existing proofs, including PNG and WebP photos, remain in history. Camera and screen capture use browser permissions and require localhost or HTTPS. In the camera preview, **Switch camera** changes the lens when another camera is available, and **Mirror image** flips both the preview and the saved proof horizontally. Both time-lapse modes compress the frames into a silent clip in the browser before upload. Camera captures cover up to two minutes of work and screen captures cover up to 30 seconds. Clips play about eight times faster.

---

## Why

Most people already know which habits they want to build. The hard part is showing up consistently. Ante gives friends two ways to help each other follow through.

1. **Social accountability.** Your friends see your proof every day, or see that it's missing.
2. **A plan for missed days.** Friends can agree on a make-up task, such as scheduling a catch-up study session.

This project started with a group of friends who wanted to keep each other consistent on LeetCode.

---

## Planned pact workflow

1. **Create a pact.** One person sets up the pact and invites friends by link. The pact defines:
   - the **rule** (e.g. *one approved coding-practice check-in per day*)
   - the **length** (e.g. 30 days)
   - the **daily cutoff** and timezone
   - an optional **make-up task** for missed check-ins, such as a catch-up session
2. **Submit proof in Ante.** Take a photo of handwritten code or a LeetCode solution, record a camera time-lapse while you work, or capture a screen time-lapse on a supported desktop browser. Preview the capture and retake it if needed before sending it to your pact.
3. **AI check.** A clear pass completes the scheduled check-in. The AI flags unclear proof for peer review.
4. **Peer review.** One other pact member can approve a flagged proof or reject it with a reason. Members can resubmit before midnight or clarify their original proof during the 24-hour review window.
5. **Daily results.** The server assigns timely proofs to the pact’s day. An approval within the review window completes the original day once.
6. **Track follow-through.** Ante records finalized missed check-ins by pact and member. If the pact has a make-up task, members can record when they complete it.

---

## Core principles

- **Friends only.** Invitation-only pacts let members practice with people they know.
- **Transaction-free pacts.** Ante measures progress in check-ins and make-up tasks.
- **Proof of work.** Members can take a photo, record a camera time-lapse, or capture their screen in Ante. Pact members can revisit the attachment when reviewing a check-in.
- **AI checks with peer review.** A clear AI pass completes the check-in. A pact member can verify proof that needs another look.

---

## Proof verification

### Scheduled check-ins

Pacts use Pacific time in the pilot. A new pact starts on its first full calendar day. New members begin on their next scheduled full day, and existing pacts begin tracking prospectively while retaining their original end date. Weekly schedules repeat from the first day of the pact. One, two, or three check-ins per week use days 1, days 1 and 4, or days 1, 3, and 5 of each pact week, respectively.

The server records the day when it accepts a proof. The full 11:59 PM minute counts. On-day submissions can earn one check-in per member and date. Off-schedule captures appear in history as practice. One clear AI pass or one peer approval completes the check-in, even if the decision comes during the 24 hours after cutoff. A peer rejection includes a reason. The author can submit new evidence before midnight or add one text clarification to the original proof after cutoff while the review window is open.

A scheduled day with no timely proof is **Missed**. At review expiry, a day with all timely proofs rejected is **Not completed**. A day with a decision still outstanding is **Unverified**. Missed and Not completed reset the streak. Pending and Unverified days earn zero streak credit and preserve the prior streak.

### Optional AI proof check

Peer review works on its own. To enable local AI checks, set `ANTE_PROOF_AI_ENABLED=1` and a server-only `OPENAI_API_KEY` in `.env.local`. Restart the app and make `ffmpeg` available on the server’s PATH for video evidence. The check sends the pact habit and a photo or up to three sampled video frames to OpenAI. A flag or failed check leaves the proof available for a pact member to review. [OpenAI image inputs](https://developers.openai.com/api/docs/guides/images-vision)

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
- One in-app capture for each new proof using the camera or supported desktop screen recording
- AI analysis with structured output
- Peer approve/reject with a review window
- Persistent submission history for later review, daily pass/fail evaluation after review resolution, streaks, and a group feed
- Tracking for missed check-ins and agreed make-up tasks per pact member
- Notifications for proofs waiting for review and approaching cutoffs

**Out of scope (for now)**
- Cash stakes, dollar-denominated debts, payment links, and payouts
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
| File storage | Private PostgreSQL media locally and private AWS S3 on protected Preview |
| Proof review queue | Amazon SQS with job state in PostgreSQL. Synthetic publishing tested in Preview. |
| Proof reader | Python and FFmpeg with a local simulated reviewer. Model provider undecided. |
| Validation | zod |
| Notifications | Web push + email (e.g. Resend) |

### Proof pipeline

Ante saves the proof and its scheduled date together in PostgreSQL. The current optional OpenAI check reads media stored in PostgreSQL. Hosted S3 proofs use peer review.

The [proof reader](docs/superpowers/plans/2026-12-13-proof-reader-infrastructure.md) uses a Python publisher to send only a job ID through Amazon SQS. The [local media rehearsal](docs/proof-review-contract.md#rehearse-media-preparation) processes generated photos and videos using FFmpeg, simulated storage and queue clients, and a fixed reviewer response. The worker saves hidden results in PostgreSQL. Friends continue to decide check-ins. Live consumption and model integration are pending.

### Data model (draft)

The pilot schema connects accounts, pacts, and peer reviews to proof captured in Ante. [Original pilot ERD](https://www.figma.com/board/TceMtGarpzna1GmCR537IE?node-id=1-160)

| Table | Purpose |
|---|---|
| `users` | Accounts |
| `profiles` | Optional profile per account with a unique lowercase username, bio, and photo |
| `profile_posts` | Proofs the author chooses to add to their profile, with per-post visibility and posting time |
| `pacts` | Pact duration, cutoff, timezone, and optional make-up agreement |
| `members` | Pact membership and join time |
| `proofs` | Check-in title, optional explanation, media reference, server submission time, scheduled date, assessment, and clarification |
| `proof_media` | Private photo and video bytes for the local PostgreSQL pilot |
| `reviews` | Initial peer decisions and feedback |
| `clarification_reviews` | Follow-up decisions after an author clarifies the original proof |

---

## Roadmap

1. **Foundation** covers auth, pact creation, invites, member profiles, and in-app photo, time-lapse, and desktop screen capture.
2. **Accountability loop.** Submission history, peer review, review windows, daily evaluation, and streaks.
3. **Follow-through.** Missed check-in tracking by pact and member, optional make-up tasks, notifications, and duplicate detection.
4. **Productivity profiles.** Members choose which proofs and time-lapses to post, with private and public visibility per post.
5. **Beyond the MVP**
   - A pact leaderboard based on the share of scheduled check-ins each member completed over the same period, with current streaks shown alongside it
   - AI follow-up questions when an explanation is thin
   - Solo pacts with a friend acting as referee
   - Time-based rules
   - Other habits (gym, reading, language practice) using the same proof → review → progress loop

---

## Open questions

- **Capture limits** include supported formats, recording length and time-lapse speed. Private recordings stay until the author deletes them. The deletion workflow and backup retention are still pending.
- **Make-up tasks.** Decide how members confirm completion of an agreed task.
