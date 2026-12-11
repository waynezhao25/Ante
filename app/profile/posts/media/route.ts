import { account, parseRecordId } from "../../../account/store";
import { db } from "../../../database/postgres";
import { readPostMedia } from "../../../database/profile-posts";
import { privateMediaHeaders, proofMediaResponse } from "../../../lib/proof-media";

export async function GET(request: Request) {
  const id = parseRecordId(new URL(request.url).searchParams.get("id"));
  const user = await account();
  const media = id ? await readPostMedia(db(), id, user?.id ?? null) : undefined;
  if (!media) return new Response(null, { status: 404, headers: privateMediaHeaders });
  return proofMediaResponse(media.bytes, media.content_type,
    request.headers.has("if-range") ? null : request.headers.get("range"));
}
