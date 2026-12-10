import { account, parseRecordId } from "../../account/store";
import { db } from "../../database/postgres";

export async function GET(request: Request) {
  const user = await account();
  const id = parseRecordId(new URL(request.url).searchParams.get("id"));
  if (!user || !id) return new Response(null, {status: 404});
  const { rows: [row] } = await db().query<{ image: Buffer; image_type: string | null }>(`
    SELECT image, image_type FROM proofs JOIN members ON members.pact=proofs.pact
    WHERE proofs.id=$1 AND members.user_id=$2 AND image IS NOT NULL
  `, [id, user.id]);
  if (!row) return new Response(null, {status: 404});
  return new Response(new Uint8Array(row.image), {headers: {
    "Content-Type": String(row.image_type), "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }});
}
