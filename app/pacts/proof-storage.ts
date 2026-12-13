import "server-only";

import { GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { awsCredentialsProvider } from "@vercel/oidc-aws-credentials-provider";
import type { ProofUpload } from "../database/proof-uploads";
import { detectProofContentType, privateMediaHeaders, proofMediaResponse, validUploadSize, type StoredProofMedia } from "../lib/proof-media";
import { inspectProofVideo } from "../lib/proof-video-inspection";

export function proofObjectStorageEnabled() {
  return process.env.VERCEL === "1" || Boolean(process.env.ANTE_S3_BUCKET?.trim());
}

function readStorageSettings() {
  const bucket = process.env.ANTE_S3_BUCKET?.trim();
  const region = process.env.ANTE_S3_REGION?.trim();
  const roleArn = process.env.AWS_ROLE_ARN?.trim();
  return bucket && region && roleArn ? { bucket, region, roleArn } : null;
}

export function proofObjectStorageConfigured() {
  return readStorageSettings() !== null;
}

let storage: { client: S3Client; bucket: string } | undefined;

function proofStorage() {
  if (storage) return storage;
  const settings = readStorageSettings();
  if (!settings) throw new Error("Ante proof storage settings are incomplete.");
  const { bucket, region, roleArn } = settings;
  // Use AWS regional endpoints on Vercel. Local rehearsals can point to a test server.
  const clientConfig = { region, ignoreConfiguredEndpointUrls: process.env.VERCEL === "1" };
  const client = new S3Client({
    ...clientConfig,
    credentials: awsCredentialsProvider({ roleArn, clientConfig }),
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  return storage = { client, bucket };
}

export function signedProofUpload(client: S3Client, bucket: string, upload: ProofUpload, expiresIn: number) {
  return getSignedUrl(client, new PutObjectCommand({
    Bucket: bucket,
    Key: upload.object_key,
    ContentType: upload.expected_type,
    ContentLength: upload.expected_size,
    IfNoneMatch: "*",
  }), {
    expiresIn,
    signableHeaders: new Set(["content-type", "content-length", "if-none-match"]),
  });
}

export async function createProofUploadUrl(upload: ProofUpload) {
  const remaining = Math.floor((upload.expires_at.getTime() - Date.now()) / 1000);
  if (remaining < 1) return null;
  const { client, bucket } = proofStorage();
  return signedProofUpload(client, bucket, upload, Math.min(300, remaining));
}

async function readObjectRange(stream: ReadableStream<Uint8Array>, length: number, signal: AbortSignal) {
  const bytes = Buffer.alloc(length);
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return offset === length ? bytes : null;
      if (value.byteLength > length - offset) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function inspectProofObject(client: S3Client, bucket: string, upload: ProofUpload) {
  if (!validUploadSize(upload.expected_type, upload.expected_size)) return "invalid" as const;
  const video = upload.expected_type.startsWith("video/");
  const length = video ? upload.expected_size : Math.min(upload.expected_size, 65_536);
  const lastByte = length - 1;
  const range = `bytes 0-${lastByte}/${upload.expected_size}`;
  const signal = AbortSignal.timeout(10_000);
  try {
    const object = await client.send(new GetObjectCommand({
      Bucket: bucket, Key: upload.object_key, Range: `bytes=0-${lastByte}`,
    }), { abortSignal: signal });
    if (!object.Body) return "invalid" as const;
    const stream = object.Body.transformToWebStream();
    if (object.ContentRange !== range || object.ContentLength !== length || object.ContentType !== upload.expected_type) {
      await stream.cancel();
      return "invalid" as const;
    }
    const bytes = await readObjectRange(stream, length, signal);
    if (!bytes || detectProofContentType(bytes, upload.expected_size) !== upload.expected_type) return "invalid" as const;
    if (!video) return "verified" as const;
    const verdict = await inspectProofVideo(bytes, upload.expected_type);
    return verdict === "visible" ? "verified" as const : verdict;
  } catch (failure) {
    // With object-only permissions, S3 can return 403 for a missing key.
    if (failure instanceof S3ServiceException && [403, 404].includes(failure.$metadata.httpStatusCode ?? 0))
      return "missing" as const;
    return "unavailable" as const;
  }
}

export function verifyProofObject(upload: ProofUpload) {
  const { client, bucket } = proofStorage();
  return inspectProofObject(client, bucket, upload);
}

export async function serveStoredProofMedia(media: StoredProofMedia, range: string | null) {
  if (media.bytes) return proofMediaResponse(media.bytes, media.content_type, range);
  if (!media.object_key) return new Response(null, { status: 404, headers: privateMediaHeaders });
  try {
    const { client, bucket } = proofStorage();
    const url = await getSignedUrl(client, new GetObjectCommand({
      Bucket: bucket, Key: media.object_key,
      ResponseContentType: media.content_type, ResponseCacheControl: privateMediaHeaders["Cache-Control"],
    }), { expiresIn: 60 });
    return new Response(null, { status: 307, headers: { ...privateMediaHeaders, Location: url, "Referrer-Policy": "no-referrer" } });
  } catch {
    return new Response(null, { status: 503, headers: privateMediaHeaders });
  }
}
