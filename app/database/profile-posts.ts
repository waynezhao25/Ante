import type { Pool } from "pg";
import type { StoredProofMedia } from "../lib/proof-media";
import type { ProfilePost, PostVisibility } from "../lib/profiles";

type PostRow = {
  id: number;
  title: string;
  pact_name: string | null;
  explanation: string;
  posted_at: string;
  visibility: PostVisibility;
  has_photo: boolean;
  has_video: boolean;
};

const postColumns = `p.id, p.title, p.explanation, post.posted_at, post.visibility,
  p.video_key IS NOT NULL AS has_video,
  (p.image_key IS NOT NULL OR (p.image IS NOT NULL AND p.image_type IN ('image/jpeg','image/png','image/webp'))) AS has_photo`;

function toPost(row: PostRow): ProfilePost {
  return {
    id: String(row.id),
    title: row.title,
    pactName: row.pact_name ?? undefined,
    text: row.explanation,
    postedAt: new Date(Number(row.posted_at)).toISOString(),
    visibility: row.visibility,
    media: row.has_video || row.has_photo
      ? { src: `/profile/posts/media?id=${row.id}`, kind: row.has_video ? "video" : "photo" }
      : undefined,
  };
}

export async function readOwnPosts(sql: Pool, userId: number) {
  const { rows } = await sql.query<PostRow>(`
    SELECT ${postColumns}, pact.activity AS pact_name
    FROM proofs p JOIN profile_posts post ON post.proof_id=p.id
    JOIN pacts pact ON pact.id=p.pact
    WHERE p.author=$1
    ORDER BY post.posted_at DESC, p.id DESC
  `, [userId]);
  return rows.map(toPost);
}

export async function readPublicPosts(sql: Pool, username: string, viewerId: number | null = null) {
  const { rows } = await sql.query<PostRow>(`
    SELECT ${postColumns}, pact.activity AS pact_name
    FROM profiles owner JOIN proofs p ON p.author=owner.user_id JOIN profile_posts post ON post.proof_id=p.id
    LEFT JOIN members viewer ON viewer.pact=p.pact AND viewer.user_id=$2
    LEFT JOIN pacts pact ON pact.id=p.pact AND (viewer.user_id IS NOT NULL OR p.author=$2)
    WHERE owner.username=$1 AND post.visibility='public'
    ORDER BY post.posted_at DESC, p.id DESC
  `, [username, viewerId]);
  return rows.map(toPost);
}

export async function addProfilePost(sql: Pool, proofId: number, userId: number, postedAt: number) {
  const { rows: [result] } = await sql.query<{ can_post: boolean }>(`
    WITH authored AS (
      SELECT p.id FROM proofs p JOIN profiles owner ON owner.user_id=p.author
      WHERE p.id=$1 AND p.author=$2
    ), posted AS (
      INSERT INTO profile_posts (proof_id, posted_at)
      SELECT id,$3 FROM authored ON CONFLICT (proof_id) DO NOTHING
    )
    SELECT EXISTS (SELECT 1 FROM authored) AS can_post
  `, [proofId, userId, postedAt]);
  return result.can_post;
}

export async function updatePostVisibility(sql: Pool, proofId: number, userId: number, visibility: PostVisibility) {
  const result = await sql.query(`
    UPDATE profile_posts post SET visibility=$3 FROM proofs p
    WHERE post.proof_id=p.id AND p.id=$1 AND p.author=$2
  `, [proofId, userId, visibility]);
  return Boolean(result.rowCount);
}

export async function readPostMedia(sql: Pool, proofId: number, viewerId: number | null) {
  const { rows: [row] } = await sql.query<StoredProofMedia>(`
    SELECT COALESCE(media.bytes, p.image) AS bytes, media.object_key, COALESCE(p.media_content_type,p.image_type) AS content_type
    FROM profile_posts post JOIN proofs p ON p.id=post.proof_id
    JOIN profiles owner ON owner.user_id=p.author
    LEFT JOIN proof_media media ON media.id=COALESCE(p.image_key, p.video_key)
    WHERE p.id=$1 AND (post.visibility='public' OR p.author=$2)
      AND (COALESCE(media.bytes,p.image) IS NOT NULL OR media.object_key IS NOT NULL)
      AND COALESCE(p.media_content_type,p.image_type) IN ('image/jpeg','image/png','image/webp','video/webm','video/mp4')
  `, [proofId, viewerId]);
  return row;
}
