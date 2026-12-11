import type { Pool } from "pg";
import { profilePhotoUrl } from "../lib/profiles";
import { dayKey, type Assessment, type MemberCheckIn, type Pact, type Proof, type Status } from "../lib/proofs";
import { checkInProgress, memberStart, scheduleFromRow, type PactSchedule, type ScheduleRow } from "../lib/pact-schedule";
import { canClarifyProof, canReviewProof } from "./proof-reviews";

type WorkspaceRow = ScheduleRow & {
  pact_id: number;
  activity: string;
  member_id: number;
  joined_at: string | null;
  username: string | null;
  photo_version: string | null;
} & ({ proof_id: null } | {
  proof_id: number;
  title: string;
  problem_number: number | null;
  difficulty: string;
  explanation: string;
  submitted_at: string;
  has_legacy_image: boolean;
  has_image: boolean;
  has_video: boolean;
  posted: boolean;
  pact_day: string | null;
  scheduled_day: string | null;
  cutoff_at: string | null;
  review_deadline: string | null;
  assessment: Assessment | null;
  assessment_note: string | null;
  clarification: string | null;
  decision: Exclude<Status, "pending"> | null;
  note: string | null;
  reviewer: number | null;
  reviewer_username: string | null;
  latest_decision: Exclude<Status, "pending"> | null;
  latest_note: string | null;
  latest_reviewer: number | null;
  latest_reviewer_username: string | null;
});

export async function readPactWorkspace(sql: Pool, viewerId: number, now: Date) {
  const checkInDay = dayKey(now);
  const { rows } = await sql.query<WorkspaceRow>(`
    SELECT p.id AS pact_id, p.activity, p.frequency, p.days, p.started, p.time_zone,
      p.first_day::text, p.tracking_from::text, m.user_id AS member_id, m.joined_at,
      owner_profile.username, owner_profile.photo_version,
      pr.id AS proof_id, pr.title, pr.problem_number, pr.difficulty, pr.explanation,
      pr.submitted_at, pr.image IS NOT NULL AS has_legacy_image,
      pr.image_key IS NOT NULL AS has_image, pr.video_key IS NOT NULL AS has_video,
      post.proof_id IS NOT NULL AS posted,
      pr.pact_day::text, pr.scheduled_day::text, pr.cutoff_at, pr.review_deadline,
      pr.assessment, pr.assessment_note, pr.clarification,
      r.decision, r.note, r.reviewer, reviewer_profile.username AS reviewer_username,
      latest.decision AS latest_decision, latest.note AS latest_note, latest.reviewer AS latest_reviewer,
      latest_profile.username AS latest_reviewer_username
    FROM members viewer
    JOIN pacts p ON p.id=viewer.pact
    JOIN members m ON m.pact=p.id
    LEFT JOIN profiles owner_profile ON owner_profile.user_id=m.user_id
    LEFT JOIN proofs pr ON pr.pact=p.id AND pr.author=m.user_id
    LEFT JOIN profile_posts post ON post.proof_id=pr.id AND pr.author=viewer.user_id
    LEFT JOIN reviews r ON r.proof=pr.id
    LEFT JOIN clarification_reviews latest ON latest.proof=pr.id
    LEFT JOIN members latest_member ON latest_member.pact=p.id AND latest_member.user_id=latest.reviewer
    LEFT JOIN profiles latest_profile ON latest_profile.user_id=latest_member.user_id
    LEFT JOIN members reviewer ON reviewer.pact=p.id AND reviewer.user_id=r.reviewer
    LEFT JOIN profiles reviewer_profile ON reviewer_profile.user_id=reviewer.user_id
    WHERE viewer.user_id=$1
    ORDER BY p.id DESC, (m.user_id=viewer.user_id) DESC, m.user_id
  `, [viewerId]);

  const pacts: Pact[] = [];
  const proofs: Proof[] = [];
  const schedules = new Map<string, { schedule: PactSchedule; today: string; cutoffs: Map<string, number> }>();
  const members = new Map<MemberCheckIn, { start: string; statuses: Map<string, Status[]> }>();
  const asOf = now.getTime();
  for (const row of rows) {
    const pactId = String(row.pact_id);
    let pact = pacts.at(-1);
    if (pact?.id !== pactId) {
      const schedule = scheduleFromRow(row);
      const today = dayKey(now, schedule.timeZone);
      pact = { id: pactId, name: row.activity, frequency: row.frequency, checkIns: [],
        today, timeZone: schedule.timeZone, scheduleLabel: row.frequency };
      schedules.set(pactId, { schedule, today, cutoffs: new Map() });
      pacts.push(pact);
    }

    const memberId = String(row.member_id);
    let checkIn = pact.checkIns.at(-1);
    if (checkIn?.memberId !== memberId) {
      const mine = row.member_id === viewerId;
      const label = mine ? "You" : row.username ? `@${row.username}` : `Member ${memberId}`;
      checkIn = { memberId, label, mine, pending: 0, approved: 0, rejected: 0 };
      if (row.username) checkIn.profile = {
        username: row.username,
        photo: profilePhotoUrl(row.member_id, row.photo_version),
      };
      pact.checkIns.push(checkIn);
      const { schedule } = schedules.get(pactId)!;
      members.set(checkIn, { start: memberStart(schedule, row.joined_at), statuses: new Map() });
    }

    if (row.proof_id === null) continue;
    const submitted = new Date(Number(row.submitted_at));
    const day = row.pact_day ?? dayKey(submitted, row.time_zone);
    const decision = row.clarification === null ? row.decision : row.latest_decision;
    const status = decision ?? (row.assessment === "passed" ? "approved" : "pending");
    if (day === pact.today) checkIn[status] += 1;
    if (row.scheduled_day) {
      const { statuses } = members.get(checkIn)!;
      const dayStatuses = statuses.get(row.scheduled_day) ?? [];
      dayStatuses.push(status);
      statuses.set(row.scheduled_day, dayStatuses);
    }

    let assessment = row.assessment ?? undefined;
    if (assessment === "pending") {
      if (row.decision) assessment = undefined;
      else if (asOf >= Number(row.review_deadline)) assessment = "unavailable";
    }
    const originalReview = row.decision
      ? describeReview(row.reviewer_username, row.reviewer, row.note || row.decision) : undefined;
    const latestReview = row.latest_decision
      ? describeReview(row.latest_reviewer_username, row.latest_reviewer, row.latest_note || row.latest_decision) : undefined;

    proofs.push({
      id: String(row.proof_id), pactId, mine: checkIn.mine, author: checkIn.label,
      authorProfile: checkIn.profile,
      posted: checkIn.mine ? row.posted : undefined,
      problem: row.title, number: String(row.problem_number ?? ""),
      difficulty: row.difficulty, text: row.explanation,
      submittedAt: submitted.toISOString(), status,
      image: row.has_image ? `/proofs/media?id=${row.proof_id}`
        : row.has_legacy_image ? `/proofs/image?id=${row.proof_id}` : undefined,
      video: row.has_video ? `/proofs/media?id=${row.proof_id}` : undefined,
      review: latestReview ? `${originalReview} · Follow-up: ${latestReview}` : originalReview,
      assessment,
      assessmentNote: row.assessment_note ?? undefined,
      pactDay: day,
      clarification: row.clarification ?? undefined,
      canReview: !checkIn.mine && canReviewProof(row, row, asOf),
      canClarify: checkIn.mine && canClarifyProof(row, row, asOf),
      approvalSource: status === "approved" ? (decision === "approved" ? "peer" : "ai") : undefined,
    });
  }

  for (const pact of pacts) {
    const { schedule, today, cutoffs } = schedules.get(pact.id)!;
    for (const checkIn of pact.checkIns) {
      const { start, statuses } = members.get(checkIn)!;
      Object.assign(checkIn, checkInProgress(schedule, start, today, asOf, statuses, cutoffs));
    }
  }
  proofs.sort((first, second) => Date.parse(second.submittedAt) - Date.parse(first.submittedAt));
  return { pacts, proofs, checkInDay };
}

function describeReview(username: string | null, reviewer: number | null, note: string) {
  return `${username ? `@${username}` : `Member ${reviewer}`}: ${note}`;
}
