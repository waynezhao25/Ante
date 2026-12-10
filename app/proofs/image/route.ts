import { account, db } from "../../account/store";

export async function GET(request: Request) {
  const user = await account();
  const id = new URL(request.url).searchParams.get("id");
  const row = user && db().prepare(`
    SELECT image, image_type FROM proofs JOIN members ON members.pact=proofs.pact
    WHERE proofs.id=? AND members.user=? AND image IS NOT NULL
  `).get(id, user.id);
  if (!row) return new Response(null, {status: 404});
  return new Response(new Uint8Array(row.image as Uint8Array), {headers: {
    "Content-Type": String(row.image_type), "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }});
}
