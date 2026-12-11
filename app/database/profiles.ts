import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { ImageType } from "../lib/images";
import { profilePhotoUrl, type Profile } from "../lib/profiles";

type ProfileRow = { user_id: number; username: string; bio: string; photo_version: string | null };
export type PhotoUpdate = "keep" | "remove" | { bytes: Buffer; type: ImageType };

const canViewProfile = `
  (p.user_id=$2 OR EXISTS (
    SELECT 1 FROM members owner JOIN members viewer ON viewer.pact=owner.pact
    WHERE owner.user_id=p.user_id AND viewer.user_id=$2
  ) OR EXISTS (
    SELECT 1 FROM proofs proof JOIN profile_posts post ON post.proof_id=proof.id
    WHERE proof.author=p.user_id AND post.visibility='public'
  ))`;

export async function readOwnProfile(sql: Pool, userId: number): Promise<Profile | null> {
  const { rows: [row] } = await sql.query<ProfileRow>(
    "SELECT user_id, username, bio, photo_version FROM profiles WHERE user_id=$1",
    [userId],
  );
  return row ? { username: row.username, bio: row.bio, photo: profilePhotoUrl(row.user_id, row.photo_version) } : null;
}

export async function readMemberProfile(sql: Pool, username: string, viewerId: number | null): Promise<Profile | null> {
  const { rows: [row] } = await sql.query<ProfileRow>(`
    SELECT p.user_id, p.username, p.bio, p.photo_version FROM profiles p
    WHERE p.username=$1 AND ${canViewProfile}
  `, [username, viewerId]);
  return row ? { username: row.username, bio: row.bio, photo: profilePhotoUrl(row.user_id, row.photo_version) } : null;
}

export async function readProfilePhoto(sql: Pool, userId: number, viewerId: number | null) {
  const { rows: [row] } = await sql.query<{ photo: Buffer; photo_type: ImageType }>(`
    SELECT p.photo, p.photo_type FROM profiles p
    WHERE p.user_id=$1 AND p.photo IS NOT NULL AND ${canViewProfile}
  `, [userId, viewerId]);
  return row;
}

export async function upsertProfile(
  sql: Pool, userId: number, username: string, bio: string, photo: PhotoUpdate, keepBio = false,
): Promise<Profile | null> {
  const image = typeof photo === "object" ? photo : null;
  try {
    const { rows: [row] } = await sql.query<ProfileRow>(`
      INSERT INTO profiles (user_id, username, bio, photo, photo_type, photo_version)
      VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (user_id) DO UPDATE SET
        username=EXCLUDED.username, bio=CASE WHEN $8 THEN profiles.bio ELSE EXCLUDED.bio END,
        photo=CASE WHEN $7 THEN profiles.photo ELSE EXCLUDED.photo END,
        photo_type=CASE WHEN $7 THEN profiles.photo_type ELSE EXCLUDED.photo_type END,
        photo_version=CASE WHEN $7 THEN profiles.photo_version ELSE EXCLUDED.photo_version END
      RETURNING user_id, username, bio, photo_version
    `, [userId, username, bio, image?.bytes ?? null, image?.type ?? null, image ? randomUUID() : null, photo === "keep", keepBio]);
    return { username: row.username, bio: row.bio, photo: profilePhotoUrl(row.user_id, row.photo_version) };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505" &&
      "constraint" in error && error.constraint === "profiles_username_key") return null;
    throw error;
  }
}

export async function updateProfileDetails(sql: Pool, userId: number, bio: string | null, photo: PhotoUpdate): Promise<Profile | null> {
  const image = typeof photo === "object" ? photo : null;
  const { rows: [row] } = await sql.query<ProfileRow>(`
    UPDATE profiles SET
      bio=COALESCE($2,bio),
      photo=CASE WHEN $6 THEN photo ELSE $3 END,
      photo_type=CASE WHEN $6 THEN photo_type ELSE $4 END,
      photo_version=CASE WHEN $6 THEN photo_version ELSE $5 END
    WHERE user_id=$1
    RETURNING user_id, username, bio, photo_version
  `, [userId, bio, image?.bytes ?? null, image?.type ?? null, image ? randomUUID() : null, photo === "keep"]);
  return row ? { username: row.username, bio: row.bio, photo: profilePhotoUrl(row.user_id, row.photo_version) } : null;
}
