import "server-only";

import { GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { awsCredentialsProvider } from "@vercel/oidc-aws-credentials-provider";
import type { ProofUpload } from "../database/proof-uploads";
import { detectProofContentType, privateMediaHeaders, proofMediaResponse, type StoredProofMedia } from "../lib/proof-media";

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

export async function inspectProofObject(client: S3Client, bucket: string, upload: ProofUpload) {
  const lastByte = Math.min(upload.expected_size, 65_536) - 1;
  const range = `bytes 0-${lastByte}/${upload.expected_size}`;
  try {
    const object = await client.send(new GetObjectCommand({
      Bucket: bucket, Key: upload.object_key, Range: `bytes=0-${lastByte}`,
    }));
    if (!object.Body) return "invalid" as const;
    if (object.ContentRange !== range || object.ContentLength !== lastByte + 1 || object.ContentType !== upload.expected_type) {
      await object.Body.transformToWebStream().cancel();
      return "invalid" as const;
    }
    const bytes = Buffer.from(await object.Body.transformToByteArray());
    return bytes.length === lastByte + 1 && detectProofContentType(bytes, upload.expected_size) === upload.expected_type
      ? "verified" as const : "invalid" as const;
  } catch (failure) {
    // With object-only permissions, S3 can return 403 for a missing key.
    if (failure instanceof S3ServiceException && [403, 404].includes(failure.$metadata.httpStatusCode ?? 0))
      return "missing" as const;
    throw failure;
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
