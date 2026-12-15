import { detectImageType, type ImageType } from "./images";
import { PROOF_PHOTO_MAX_BYTES, PROOF_VIDEO_MAX_BYTES } from "./proofs";

export type ProofContentType = ImageType | "video/webm" | "video/mp4";

export type ProofFields = {
  submissionId: string;
  title: string;
  explanation: string;
};

export type ProofCapture = ProofFields & { bytes: Buffer; contentType: ProofContentType };
export type StoredProofMedia = { bytes: Buffer | null; object_key: string | null; content_type: ProofContentType };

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

export function detectProofContentType(bytes: Buffer, fullSize = bytes.length): ProofContentType | undefined {
  const image = detectImageType(bytes);
  if (image) return image;
  if (isWebM(bytes)) return "video/webm";
  if (bytes.length >= 16 && bytes.toString("latin1", 4, 8) === "ftyp" &&
      bytes.readUInt32BE(0) >= 16 && bytes.readUInt32BE(0) <= fullSize &&
      /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(bytes.toString("latin1", 8, 12)))
    return "video/mp4";
  return undefined;
}

export function validSubmissionId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function readProofFields(submissionId: unknown, title: unknown, explanation: unknown): ProofFields | string {
  if (!validSubmissionId(submissionId)) return "Start a new proof submission and try again.";
  if (typeof title !== "string" || title.trim().length > 120 || title.includes("\0") ||
      typeof explanation !== "string" || explanation.trim().length > 5000 || explanation.includes("\0"))
    return "Keep the title within 120 characters and the note within 5,000 characters.";
  return { submissionId, title: title.trim(), explanation: explanation.trim() };
}

export function validUploadSize(type: unknown, size: unknown): type is ProofContentType {
  if (typeof type !== "string" || typeof size !== "number" || !Number.isInteger(size) || size < 1) return false;
  if (["image/jpeg", "image/png", "image/webp"].includes(type)) return size <= PROOF_PHOTO_MAX_BYTES;
  return ["video/webm", "video/mp4"].includes(type) && size <= PROOF_VIDEO_MAX_BYTES;
}

export const captureRequired = "Take a photo or record a time-lapse in Ante.";

// Check the format produced by each recorder. A browser cannot attest to the origin of the bytes.
export function matchesCaptureMode(mode: unknown, type: unknown) {
  if (mode === "photo") return type === "image/jpeg";
  return (mode === "timelapse" || mode === "screen") && (type === "video/webm" || type === "video/mp4");
}

export async function readProofCapture(data: FormData): Promise<ProofCapture | string> {
  if (!(data instanceof FormData) || data.getAll("captureMode").length !== 1) return captureRequired;
  const files = data.getAll("media");
  const [file] = files;
  const extraFile = Array.from(data).some(([name, value]) => name !== "media" && value instanceof File);
  if (files.length !== 1 || !(file instanceof File) || !file.size || extraFile)
    return captureRequired;
  if (file.size > PROOF_VIDEO_MAX_BYTES) return "This capture is over 12 MB. Try a shorter recording.";

  const fields = readProofFields(data.get("submissionId"), data.get("title") ?? "", data.get("explanation") ?? "");
  if (typeof fields === "string") return fields;
  if (data.getAll("submissionId").length !== 1) return "Start a new proof submission and try again.";
  if (data.getAll("title").length > 1 || data.getAll("explanation").length > 1)
    return "Keep the title within 120 characters and the note within 5,000 characters.";

  const bytes = Buffer.from(await file.arrayBuffer());
  const type = detectProofContentType(bytes);
  if (!type || !matchesCaptureMode(data.get("captureMode"), type)) return captureRequired;
  if (type.startsWith("image/") && bytes.length > PROOF_PHOTO_MAX_BYTES)
    return "This photo is over 5 MB. Retake the photo.";
  return { ...fields, bytes, contentType: type };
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
