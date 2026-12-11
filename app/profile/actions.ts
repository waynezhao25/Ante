"use server";

import { revalidatePath } from "next/cache";
import { account } from "../account/store";
import { db } from "../database/postgres";
import { upsertProfile, type PhotoUpdate } from "../database/profiles";
import { detectImageType } from "../lib/images";
import { BIO_LIMIT, PROFILE_PHOTO_LIMIT, USERNAME_PATTERN, type Profile } from "../lib/profiles";

export async function saveProfile(data: FormData): Promise<{ profile: Profile } | { error: string; field?: string }> {
  const user = await account();
  if (!user) return { error: "Sign in to edit your profile." };
  if (!(data instanceof FormData)) return { error: "Enter your profile details and try again." };

  const rawUsername = data.get("username");
  const username = typeof rawUsername === "string" ? rawUsername.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username))
    return { error: "Use 3–24 letters, numbers, or underscores and start with a letter or number.", field: "username" };

  const rawBio = data.get("bio");
  const bio = typeof rawBio === "string" ? rawBio.trim() : "";
  if (bio.length > BIO_LIMIT || bio.includes("\0"))
    return { error: "Keep your bio within 280 characters.", field: "bio" };

  let photo: PhotoUpdate = data.get("removePhoto") === "yes" ? "remove" : "keep";
  const file = data.get("photo");
  if (file instanceof File && file.size > 0) {
    if (file.size > PROFILE_PHOTO_LIMIT) return { error: "Choose a photo up to 3 MB.", field: "photo" };
    const bytes = Buffer.from(await file.arrayBuffer());
    const type = detectImageType(bytes);
    if (!type) return { error: "Choose a JPEG, PNG, or WebP photo.", field: "photo" };
    photo = { bytes, type };
  }

  const profile = await upsertProfile(db(), user.id, username, bio, photo);
  if (!profile) return { error: "That username is taken. Try a different one.", field: "username" };
  revalidatePath("/profile");
  revalidatePath("/pacts");
  return { profile };
}
