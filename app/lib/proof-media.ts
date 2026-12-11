import { PROOF_PHOTO_MAX_BYTES, PROOF_VIDEO_MAX_BYTES } from "./proofs";

export type ProofContentType = "image/jpeg" | "image/png" | "image/webp" | "video/webm" | "video/mp4";

export type ProofCapture = {
  submissionId: string;
  title: string;
  explanation: string;
  bytes: Buffer;
  contentType: ProofContentType;
};

const jpegMagic = Buffer.from("ffd8ff", "hex");
const pngMagic = Buffer.from("89504e470d0a1a0a", "hex");
const ebmlMagic = Buffer.from("1a45dfa3", "hex");
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function ebmlWidth(bytes: Buffer, offset: number, limit: number) {
  const first = bytes[offset];
  if (!first) return 0;
  const width = Math.clz32(first) - 23;
  return width <= limit && offset + width <= bytes.length ? width : 0;
}

function ebmlSize(bytes: Buffer, offset: number) {
  const width = ebmlWidth(bytes, offset, 8);
  if (!width) return undefined;
  let size = bytes[offset] & (0xff >> width);
  for (let i = 1; i < width; i++) size = size * 256 + bytes[offset + i];
  const start = offset + width;
  return { start, end: start + size };
}

function isWebM(bytes: Buffer) {
  if (!bytes.subarray(0, 4).equals(ebmlMagic)) return false;
  // Read the EBML DocType element so Matroska does not pass as WebM.
  const header = ebmlSize(bytes, 4);
  if (!header || header.end > bytes.length) return false;
  for (let offset = header.start; offset < header.end;) {
    const width = ebmlWidth(bytes, offset, 4);
    if (!width) return false;
    const element = ebmlSize(bytes, offset + width);
    if (!element || element.end > header.end) return false;
    if (width === 2 && bytes.readUInt16BE(offset) === 0x4282)
      return bytes.toString("latin1", element.start, element.end) === "webm";
    offset = element.end;
  }
  return false;
}

function contentType(bytes: Buffer): ProofContentType | undefined {
  if (bytes.subarray(0, 3).equals(jpegMagic)) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(pngMagic)) return "image/png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && /^WEBP(?:VP8 |VP8L|VP8X)$/.test(bytes.toString("latin1", 8, 16)))
    return "image/webp";
  if (isWebM(bytes)) return "video/webm";
  if (bytes.length >= 16 && bytes.toString("latin1", 4, 8) === "ftyp" &&
      bytes.readUInt32BE(0) >= 16 && bytes.readUInt32BE(0) <= bytes.length &&
      /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(bytes.toString("latin1", 8, 12)))
    return "video/mp4";
  return undefined;
}

export async function readProofCapture(data: FormData): Promise<ProofCapture | string> {
  if (!(data instanceof FormData)) return "Add one photo or video of your work.";
  const files = data.getAll("media");
  const [file] = files;
  const extraFile = Array.from(data).some(([name, value]) => name !== "media" && value instanceof File);
  if (files.length !== 1 || !(file instanceof File) || !file.size || extraFile)
    return "Add one photo or video of your work.";
  if (file.size > PROOF_VIDEO_MAX_BYTES) return "Choose a photo up to 5 MB or a video up to 12 MB.";

  const submissionId = data.get("submissionId");
  if (typeof submissionId !== "string" || !uuid.test(submissionId) || data.getAll("submissionId").length !== 1)
    return "Start a new proof submission and try again.";
  const title = data.get("title") ?? "";
  const explanation = data.get("explanation") ?? "";
  if (typeof title !== "string" || title.trim().length > 120 || title.includes("\0") ||
      typeof explanation !== "string" || explanation.trim().length > 5000 || explanation.includes("\0") ||
      data.getAll("title").length > 1 || data.getAll("explanation").length > 1)
    return "Keep the title within 120 characters and the note within 5,000 characters.";

  const bytes = Buffer.from(await file.arrayBuffer());
  const type = contentType(bytes);
  if (!type) return "Choose a JPEG, PNG or WebP photo, or a WebM or MP4 video.";
  if (type.startsWith("image/") && bytes.length > PROOF_PHOTO_MAX_BYTES)
    return "Choose a photo up to 5 MB.";
  return { submissionId, title: title.trim(), explanation: explanation.trim(), bytes, contentType: type };
}

export const privateMediaHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export function proofMediaResponse(bytes: Buffer, type: ProofContentType, range: string | null) {
  const headers = new Headers(privateMediaHeaders);
  headers.set("Content-Type", type);
  const size = bytes.length;
  if (type.startsWith("video/")) {
    headers.set("Accept-Ranges", "bytes");
    if (range !== null) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      if (match && (match[1] || match[2])) {
        const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
        const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
        if (start <= end) {
          headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
          headers.set("Content-Length", String(end - start + 1));
          return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers });
        }
      }
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
  }
  headers.set("Content-Length", String(size));
  return new Response(new Uint8Array(bytes), { headers });
}
