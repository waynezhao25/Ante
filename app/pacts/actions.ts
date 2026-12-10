"use server";

import { revalidatePath } from "next/cache";
import { account, parseRecordId } from "../account/store";
import { db } from "../database/postgres";

export async function saveProof(pact: string, data: FormData) {
  const user = await account();
  const pactId = parseRecordId(pact);
  if (!user || !pactId) return "Join this pact before submitting proof.";
  const membership = await db().query("SELECT 1 FROM members WHERE pact=$1 AND user_id=$2", [pactId, user.id]);
  if (!membership.rowCount) return "Join this pact before submitting proof.";
  const title = String(data.get("problem") ?? "").trim();
  const text = String(data.get("explanation") ?? "").trim();
  const number = String(data.get("number") ?? "").trim();
  const difficulty = String(data.get("difficulty") ?? "");
  const file = data.get("image");
  let image: Buffer | null = null;
  let mime: string | null = null;
  if (file instanceof File && file.size) {
    if (file.size > 1024 * 1024) return "Choose an image up to 1 MB.";
    image = Buffer.from(await file.arrayBuffer());
    if (image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) mime = "image/png";
    else if (image.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) mime = "image/jpeg";
    else if (image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP") mime = "image/webp";
    else return "Choose a JPEG, PNG or WebP image.";
  }
  if (!title || title.length > 120 || title.includes("\0") || text.length > 5000 || text.includes("\0") || (!text && !image))
    return "Add a title and an explanation or image of your work.";
  if ((number && !/^[1-9]\d{0,4}$/.test(number)) || !["", "Easy", "Medium", "Hard"].includes(difficulty))
    return "Check the problem number and difficulty.";
  const result = await db().query(`INSERT INTO proofs
    (pact,author,title,problem_number,difficulty,explanation,image,image_type,submitted_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(pact,author,problem_number) DO NOTHING
  `, [pactId,user.id,title,number ? Number(number) : null,difficulty,text,image,mime,Date.now()]);
  if (!result.rowCount) return "You already submitted this problem in this pact.";
  revalidatePath("/pacts");
  return null;
}

export async function saveReview(id: string, decision: string, note: string) {
  const user = await account();
  if (!user) return "Sign in to review a proof.";
  if (!["approved", "rejected"].includes(decision) || typeof note !== "string" || note.length > 1000 || note.includes("\0") ||
      (decision === "rejected" && !note.trim())) return "Check your review and include a reason for a revision.";
  const proofId = parseRecordId(id);
  if (!proofId) return "This proof is unavailable for review.";
  const result = await db().query(`INSERT INTO reviews(proof,reviewer,decision,note,reviewed_at)
    SELECT p.id,m.user_id,$3,$4,$5 FROM proofs p JOIN members m ON m.pact=p.pact
    WHERE p.id=$1 AND m.user_id=$2 AND p.author<>m.user_id ON CONFLICT(proof) DO NOTHING
  `, [proofId,user.id,decision,note.trim(),Date.now()]);
  revalidatePath("/pacts");
  return result.rowCount ? null : "This proof is unavailable for review.";
}
