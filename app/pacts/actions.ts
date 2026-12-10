"use server";

import { revalidatePath } from "next/cache";
import { account, db } from "../account/store";

export async function saveProof(pact: string, data: FormData) {
  const user = await account();
  if (!user || !db().prepare("SELECT 1 FROM members WHERE pact=? AND user=?").get(pact, user.id))
    return "Join this pact before submitting proof.";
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
  if (!title || title.length > 120 || text.length > 5000 || (!text && !image))
    return "Add a title and an explanation or image of your work.";
  if ((number && !/^[1-9]\d{0,4}$/.test(number)) || !["", "Easy", "Medium", "Hard"].includes(difficulty))
    return "Check the problem number and difficulty.";
  const result = db().prepare(`INSERT INTO proofs
    (pact,author,title,problem_number,difficulty,explanation,image,image_type,submitted_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(pact,author,problem_number) DO NOTHING`)
    .run(pact,user.id,title,number ? Number(number) : null,difficulty,text,image,mime,Date.now());
  if (!result.changes) return "You already submitted this problem in this pact.";
  revalidatePath("/pacts");
  return null;
}

export async function saveReview(id: string, decision: string, note: string) {
  const user = await account();
  if (!user) return "Sign in to review a proof.";
  if (!["approved", "rejected"].includes(decision) || typeof note !== "string" || note.length > 1000 ||
      (decision === "rejected" && !note.trim())) return "Check your review and include a reason for a revision.";
  const result = db().prepare(`INSERT INTO reviews(proof,reviewer,decision,note,reviewed_at)
    SELECT p.id,m.user,?,?,? FROM proofs p JOIN members m ON m.pact=p.pact
    WHERE p.id=? AND m.user=? AND p.author<>m.user ON CONFLICT(proof) DO NOTHING`)
    .run(decision,note.trim(),Date.now(),id,user.id);
  revalidatePath("/pacts");
  return result.changes ? null : "This proof is unavailable for review.";
}
