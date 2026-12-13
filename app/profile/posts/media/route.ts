import { account, parseRecordId } from "../../../account/store";
import { db } from "../../../database/postgres";
import { readPostMedia } from "../../../database/profile-posts";
import { privateMediaHeaders } from "../../../lib/proof-media";
import { serveStoredProofMedia } from "../../../pacts/proof-storage";

export async function GET(request: Request) {
  const id = parseRecordId(new URL(request.url).searchParams.get("id"));
  const user = await account();
  const media = id ? await readPostMedia(db(), id, user?.id ?? null) : undefined;
  if (!media) return new Response(null, { status: 404, headers: privateMediaHeaders });
  return serveStoredProofMedia(media,
    request.headers.has("if-range") ? null : request.headers.get("range"));
}
