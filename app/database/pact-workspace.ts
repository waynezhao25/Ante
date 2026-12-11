import type { Pool } from "pg";
import { profilePhotoUrl } from "../lib/profiles";
import { dayKey, type Pact, type Proof, type Status } from "../lib/proofs";

type WorkspaceRow = {
  pact_id: number;
  activity: string;
  frequency: string;
  member_id: number;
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
  decision: Exclude<Status, "pending"> | null;
  note: string | null;
  reviewer: number | null;
  reviewer_username: string | null;
});

export async function readPactWorkspace(sql: Pool, viewerId: number, now: Date) {
  const checkInDay = dayKey(now);
  const { rows } = await sql.query<WorkspaceRow>(`
    SELECT p.id AS pact_id, p.activity, p.frequency, m.user_id AS member_id,
      owner_profile.username, owner_profile.photo_version,
      pr.id AS proof_id, pr.title, pr.problem_number, pr.difficulty, pr.explanation,
      pr.submitted_at, pr.image IS NOT NULL AS has_legacy_image,
      pr.image_key IS NOT NULL AS has_image, pr.video_key IS NOT NULL AS has_video,
      post.proof_id IS NOT NULL AS posted,
      r.decision, r.note, r.reviewer, reviewer_profile.username AS reviewer_username
    FROM members viewer
    JOIN pacts p ON p.id=viewer.pact
    JOIN members m ON m.pact=p.id
    LEFT JOIN profiles owner_profile ON owner_profile.user_id=m.user_id
    LEFT JOIN proofs pr ON pr.pact=p.id AND pr.author=m.user_id
    LEFT JOIN profile_posts post ON post.proof_id=pr.id AND pr.author=viewer.user_id
    LEFT JOIN reviews r ON r.proof=pr.id
    LEFT JOIN members reviewer ON reviewer.pact=p.id AND reviewer.user_id=r.reviewer
    LEFT JOIN profiles reviewer_profile ON reviewer_profile.user_id=reviewer.user_id
    WHERE viewer.user_id=$1
    ORDER BY p.id DESC, (m.user_id=viewer.user_id) DESC, m.user_id
  `, [viewerId]);

  const pacts: Pact[] = [];
  const proofs: Proof[] = [];
  for (const row of rows) {
    const pactId = String(row.pact_id);
    let pact = pacts.at(-1);
    if (pact?.id !== pactId) {
      pact = { id: pactId, name: row.activity, frequency: row.frequency, checkIns: [] };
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
    }

    if (row.proof_id === null) continue;
    const submitted = new Date(Number(row.submitted_at));
    const status = row.decision ?? "pending";
    if (dayKey(submitted) === checkInDay) checkIn[status] += 1;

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
      review: row.decision ? `${row.reviewer_username ? `@${row.reviewer_username}` : `Member ${row.reviewer}`}: ${row.note || row.decision}` : undefined,
    });
  }

  proofs.sort((first, second) => Date.parse(second.submittedAt) - Date.parse(first.submittedAt));
  return { pacts, proofs, checkInDay };
}
