export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_]{2,23}$/;
export const BIO_LIMIT = 280;
export const PROFILE_PHOTO_LIMIT = 3 * 1024 * 1024;

export type ProfileIdentity = { username: string; photo?: string };
export type Profile = ProfileIdentity & { bio: string };

export function profilePhotoUrl(userId: number, version: string | null) {
  return version ? `/profile/photo?id=${userId}&v=${version}` : undefined;
}

export type PostVisibility = "private" | "public";
export type ProfilePost = {
  id: string;
  title: string;
  pactName?: string;
  text: string;
  postedAt: string;
  visibility: PostVisibility;
  media?: { src: string; kind: "photo" | "video" };
};
