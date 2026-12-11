"use server";

import { revalidatePath } from "next/cache";
import { account, parseRecordId } from "../../account/store";
import { db } from "../../database/postgres";
import { addProfilePost, updatePostVisibility } from "../../database/profile-posts";

export async function postProof(id: string): Promise<string | null> {
  const viewer = await account();
  const proofId = parseRecordId(id);
  if (!viewer || !proofId || !await addProfilePost(db(), proofId, viewer.id, Date.now()))
    return "This proof couldn’t be added to your profile.";
  revalidatePath("/profile");
  revalidatePath("/pacts");
  return null;
}

export async function setPostVisibility(id: string, visibility: unknown): Promise<string | null> {
  const viewer = await account();
  const proofId = parseRecordId(id);
  if (!viewer || !proofId || (visibility !== "private" && visibility !== "public") ||
      !await updatePostVisibility(db(), proofId, viewer.id, visibility))
    return "The visibility couldn’t be updated.";
  revalidatePath("/profile");
  revalidatePath("/profiles/[username]", "page");
  return null;
}
