"use server";

import { revalidatePath } from "next/cache";
import { account } from "../account/store";
import { db } from "../database/postgres";
import { updateProfileDetails, upsertProfile, type PhotoUpdate } from "../database/profiles";
import { detectImageType } from "../lib/images";
import { BIO_LIMIT, PROFILE_PHOTO_LIMIT, USERNAME_PATTERN, type Profile } from "../lib/profiles";

export async function saveProfile(data: FormData): Promise<{ profile: Profile } | { error: string }> {
  const user = await account();
  if (!user) return { error: "Sign in to edit your profile." };
  if (!(data instanceof FormData)) return { error: "Enter your profile details and try again." };

  const field = data.get("field");
  let profile: Profile | null;
  if (field === "username") {
    const raw = data.get("username");
    const username = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!USERNAME_PATTERN.test(username))
      return { error: "Use 3–24 letters, numbers, or underscores and start with a letter or number." };
    profile = await upsertProfile(db(), user.id, username, "", "keep", true);
    if (!profile) return { error: "That username is taken. Try a different one." };
  } else if (field === "bio") {
    const raw = data.get("bio");
    if (typeof raw !== "string" || raw.trim().length > BIO_LIMIT || raw.includes("\0"))
      return { error: "Keep your bio within 280 characters." };
    profile = await updateProfileDetails(db(), user.id, raw.trim(), "keep");
  } else if (field === "photo") {
    const file = data.get("photo");
    let photo: PhotoUpdate;
    if (file instanceof File && file.size > 0) {
      if (file.size > PROFILE_PHOTO_LIMIT) return { error: "Choose a photo up to 3 MB." };
      const bytes = Buffer.from(await file.arrayBuffer());
      const type = detectImageType(bytes);
      if (!type) return { error: "Choose a JPEG, PNG, or WebP photo." };
      photo = { bytes, type };
    } else if (data.get("removePhoto") === "yes") {
      photo = "remove";
    } else {
      return { error: "Choose a photo to upload." };
    }
    profile = await updateProfileDetails(db(), user.id, null, photo);
  } else {
    return { error: "Choose a profile field to edit." };
  }

  if (!profile) return { error: "Choose a username before editing your profile." };
  revalidatePath("/profile");
  revalidatePath("/profiles/[username]", "page");
  revalidatePath("/pacts");
  return { profile };
}
