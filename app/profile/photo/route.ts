import { account, parseRecordId } from "../../account/store";
import { db } from "../../database/postgres";
import { readProfilePhoto } from "../../database/profiles";

export async function GET(request: Request) {
  const user = await account();
  const id = parseRecordId(new URL(request.url).searchParams.get("id"));
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  const image = id ? await readProfilePhoto(db(), id, user?.id ?? null) : undefined;
  if (!image) return new Response(null, { status: 404, headers });
  headers.set("Content-Type", image.photo_type);
  return new Response(new Uint8Array(image.photo), { headers });
}
