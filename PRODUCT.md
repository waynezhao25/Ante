# Locked In Product Context

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The primary audience is the younger generation: friends who want to build consistent daily habits together. The product depends on existing relationships and trust within a private friend group. A narrower age range and specific audience segments remain undecided.

## Product Purpose

Locked In helps friends follow through on daily coding practice through shared commitments, visible proof of work, and peer review. Success means completing the agreed daily practice and making each person's progress and unresolved reviews clear to the group.

The README is the confirmed product intent. Its roadmap describes planned capabilities; the current implementation is a browser-local prototype.

## Positioning

The central mechanism is a friend-group pact supported by submitted evidence and human review. Players upload their own work without linking a LeetCode account. Planned AI analysis helps friends understand and review that work; peers make the final decision.

The planned honor-system ledger records agreed missed-day penalties. Locked In does not hold, pool, or transfer money; friends settle directly with each other.

## Operating Context

- A **pact** is one group commitment with members, a habit rule, a duration, a daily cutoff and timezone, and an agreed penalty.
- The initial rule is count-based: complete a specified number of distinct LeetCode problems each day. Each problem counts once per player per pact.
- Proof can be a photo of handwritten notes, a screenshot or photo of a solution, or a written explanation. Mobile-friendly submission matters because uploads are expected to include phone photos.
- Players submit proof, review friends' work, and revisit submission history. Rejections need a reason; players cannot approve their own proofs.
- The submission cutoff closes a day's submissions. AI analysis and peer review may finish later. Pending review alone must not make an on-time submission fail.
- Intended daily evaluation uses distinct approved problems submitted on time, after reviews are resolved. Server timestamps are planned; the prototype uses device timestamps.

## Capabilities and Constraints

### Implemented prototype

The Next.js App Router, React, and TypeScript frontend provides a multi-pact overview with configurable daily check-in targets, proof submission, searchable submission history, and a peer-review queue. It accepts a written explanation or a JPEG, PNG, or WebP image up to 1 MB.

Changes persist in the current browser's localStorage under `locked-in-workspace-v2`. This is not shared storage. Sample AI summaries are labeled; new submissions receive no real AI analysis. The demo uses Pacific calendar days and a midnight submission cutoff, with pending proofs available for later review.

### Planned MVP

Authentication, pact creation and invite links, shared persistent storage, server timestamps, hosted vision-model analysis, group approval thresholds, review windows, finalized daily results, streaks, notifications, and an honor-system settlement ledger remain planned. Duplicate-image and explanation-similarity checks are also planned; AI-text detectors are excluded.

The README contains proposed backend services and alternatives. Those proposals must not be presented as implemented integrations or settled vendor choices.

### Scope boundaries

The MVP excludes solo or public pacts, LeetCode account integration, and time-based rules. Holding or transferring money is outside the product's scope.

### Open decisions

- Exact audience age range and any additional audience-specific requirements.
- How many peer approvals a proof needs.
- How long the review window lasts after submission.
- What happens when too few players review or reviews remain unresolved.
- How unpaid obligations are handled.

## Brand Commitments

The product name is **Locked In**. Interface copy names habits, actions, and progress directly. The audience direction is younger users; it does not establish a specific visual style or require slang. Additional voice or identity commitments have not been confirmed.

## Evidence on Hand

- `README.md`: confirmed purpose, intended workflows, scope, roadmap, and open product questions.
- `app/workspace.tsx`: interactive prototype and its current workflows.
- `app/lib/proofs.ts`: proof model, sample submissions, validation, and date helpers.
- `app/components/workspace-ui.tsx`: shared interface elements.
- `app/layout.tsx`: product metadata.

The sample members, proofs, and AI summaries demonstrate the interface; they are not customer evidence or live AI results. No customer testimonials, adoption metrics, or outcome benchmarks have been established.

## Product Principles

1. Build accountability around friends who already know each other.
2. Make the work and its review status visible and revisitable.
3. Let AI assist interpretation while humans decide.
4. Keep submission timeliness separate from review completion.
5. Distinguish demo behavior from production capabilities in product claims.

## Accessibility & Inclusion

Preserve the current support for mobile navigation, keyboard focus, native dialogs, and reduced-motion preferences. No additional audience-specific accessibility needs or formal conformance target have been confirmed.
