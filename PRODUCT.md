# Ante Product Context

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The primary audience is the younger generation: friends who want to build consistent daily habits together. The product depends on existing relationships and trust within a private friend group. A narrower age range and specific audience segments remain undecided.

## Product Purpose

Ante helps friends follow through on daily coding practice through shared commitments, visible proof of work, and peer review. Success means completing the agreed daily practice and making each person's progress and unresolved reviews clear to the group.

The README is the confirmed product intent. Its roadmap describes planned capabilities; the current implementation uses server-side PostgreSQL.

## Positioning

The central mechanism is a friend-group pact supported by proof submitted in Ante and reviewed by friends. LeetCode is an example habit. A clear AI pass can complete a scheduled check-in. One other pact member can verify proof that needs human review.

Pacts are transaction-free. The planned follow-through view tracks finalized missed check-ins and optional make-up tasks by pact and member.

## Operating Context

- A **pact** is one group commitment with members, a habit rule, a duration, a daily cutoff and timezone, and an optional make-up agreement.
- The initial rule is count-based. A pact can set a daily target for approved check-ins, such as one coding practice session.
- Every new proof requires one photo or video. Members capture proof in Ante by taking a photo, recording a camera time-lapse, or recording a screen time-lapse on a supported desktop browser. Only profile photos can be selected from existing files.
- Members can preview, retake, or discard a capture and choose when to submit. Pact members can view the photo or play the video from the proof detail screen.
- Members can set a unique username, a short bio, and a profile photo. Pact members can open each other’s profiles. Publishing a post also makes the profile and its public posts available to visitors with the link.
- Players submit proof, review friends' work, and revisit submission history. Rejections need a reason; players cannot approve their own proofs.
- The server assigns proofs to a day using the pact’s timezone. A scheduled day with zero submissions before midnight is **Missed**. An AI pass or peer approval can complete a timely check-in during the 24-hour review window.
- A peer rejection includes a reason. Members can resubmit before cutoff or clarify the original proof for peer reconsideration during the review window. See the [pilot pact-day rules](docs/superpowers/plans/2026-12-10-pre-infrastructure.md#3-agree-on-the-pilot-rules) for the final day statuses.

## Capabilities and Constraints

### Implemented prototype

The Next.js app supports accounts, member profiles, pact creation, invitations and a members-only workspace. PostgreSQL stores proof submissions, private photo and video attachments, server timestamps and peer reviews. The workspace shows scheduled check-ins in the pact’s timezone, with daily outcomes, streaks, and missed-day counts. Peers can review a clarification submitted within the review window. Optional AI checks can assess a photo or sampled video frames.

### Planned MVP

Hosted proof processing, make-up tracking, and notifications are planned. A future pact leaderboard will compare how consistently members meet their scheduled check-ins and show their current streaks.

### Productivity profiles

Members choose which of their proofs to publish on their profile. Posts start private and can be made public individually. Pact submission history continues to support proof review.

### Scope boundaries

The MVP excludes solo or public pacts, LeetCode account integration, and time-based rules. Pact obligations are nonfinancial. The product scope excludes cash stakes, balances owed, and payouts.

### Recording retention

Private recordings stay available after a pact ends until the author deletes them. Changing profile visibility leaves the original recording in the pact. The deletion workflow for saved recordings is still planned.

### Open decisions

- Exact audience age range and any additional audience-specific requirements.
- How to handle author deletion requests and expiry of backup copies.
- How members confirm they completed an agreed make-up task.

## Brand Commitments

The product name is **Ante**. Interface copy names habits, actions, and progress directly. The everyday palette uses Flame `#F15025`, Paper `#FBF7F3` and Ink `#0A0A0A`. The header pairs four rising orange dots on a transparent background with the orange Ante wordmark. Primary buttons use dark text on orange. Status colors distinguish review outcomes alongside text labels.

The app uses Astryx components with the neutral theme. [Global styles](app/globals.css) define the palette, spacing and local font stacks. [Astryx overrides](app/astryx.css) apply them to controls and dialogs. Headings prefer Iowan Old Style and body text prefers Avenir Next. Both use fonts installed on the device, with system fallbacks.

The [ASCII flame](app/landing/flame-renderer.ts) adapts [React Bits ASCII Text](app/landing/REACT-BITS-LICENSE.md). It assembles when the landing page opens and dissolves on in-app navigation. Pointer movement gently bends the silhouette. Scrolling leaves it intact, and reduced motion shows a still flame.

## Evidence on Hand

- `README.md`: confirmed purpose, intended workflows, scope, roadmap, and open product questions.
- `app/workspace.tsx`: interactive prototype and its current workflows.
- `app/lib/proofs.ts`: proof types and Pacific date helpers.
- `app/components/workspace-ui.tsx`: shared interface elements.
- `app/layout.tsx`: product metadata.

The onboarding heatmap illustrates a hypothetical practice habit. No customer testimonials, adoption metrics, or outcome benchmarks have been established.

## Product Principles

1. Build accountability around friends who already know each other.
2. Make the work and its review status visible and revisitable.
3. Let AI assist interpretation while humans decide.
4. Keep submission timeliness separate from review completion.
5. Distinguish demo behavior from production capabilities in product claims.

## Accessibility & Inclusion

Preserve the current support for mobile navigation, keyboard focus, native dialogs, and reduced-motion preferences. No additional audience-specific accessibility needs or formal conformance target have been confirmed.
