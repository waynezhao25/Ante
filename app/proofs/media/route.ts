import { account, parseRecordId } from "../../account/store";
import { db } from "../../database/postgres";
import { readProofMedia } from "../../database/proof-media";
import { privateMediaHeaders } from "../../lib/proof-media";
import { serveStoredProofMedia } from "../../pacts/proof-storage";

export async function GET(request: Request) {
  const user = await account();
  const proofId = parseRecordId(new URL(request.url).searchParams.get("id"));
  const media = user && proofId && await readProofMedia(db(), proofId, user.id);
  if (!media) return new Response(null, { status: 404, headers: privateMediaHeaders });
  const range = request.headers.has("if-range") ? null : request.headers.get("range");
  return serveStoredProofMedia(media, range);
}
