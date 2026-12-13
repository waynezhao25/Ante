import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { S3ServiceException, type GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import type { ProofUpload } from "../database/proof-uploads";
import { inspectProofObject } from "../pacts/proof-storage";
import { proofFfmpegPath } from "./proof-ffmpeg";
import { inspectProofVideo } from "./proof-video-inspection";

const run = promisify(execFile);

async function fixtures(t: TestContext) {
  const ffmpeg = proofFfmpegPath();
  assert.ok(ffmpeg, "The proof decoder must be installed to run these integration tests.");
  const dir = await mkdtemp(join(tmpdir(), "ante-proof-frames-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return async (name: string, source: string, codec: string) => {
    const path = join(dir, name);
    const muxerArgs = name.endsWith(".webm") ? ["-live", "1"] : [];
    await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", source,
      "-t", "1", "-threads", "1", "-c:v", codec, "-pix_fmt", "yuv420p", ...muxerArgs, path], { timeout: 7000 });
    return readFile(path);
  };
}

function proofObject(bytes: Buffer, meta: Partial<{ type: string; length: number; total: number }> = {}) {
  const upload: ProofUpload = {
    object_key: "proofs/synthetic", expected_type: "video/webm", expected_size: bytes.length, expires_at: new Date(0),
  };
  const client = {
    async send(command: GetObjectCommand) {
      assert.deepEqual(command.input, { Bucket: "proof-fixture", Key: upload.object_key, Range: `bytes=0-${bytes.length - 1}` });
      return {
        ContentRange: `bytes 0-${bytes.length - 1}/${meta.total ?? bytes.length}`,
        ContentLength: meta.length ?? bytes.length,
        ContentType: meta.type ?? upload.expected_type,
        Body: {
          transformToWebStream: () => new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes.subarray(0, 8));
              controller.enqueue(bytes.subarray(8));
              controller.close();
            },
          }),
        },
      };
    },
  } as unknown as S3Client;
  return { upload, client };
}

test("trusted decoder rejects blank WebM and accepts visible MP4 work", async (t) => {
  const clip = await fixtures(t);
  const blank = await clip("blank.webm", "color=c=black:size=192x108:rate=12", "libvpx");
  const work = await clip("work.mp4", "testsrc2=size=192x108:rate=12", "mpeg4");
  assert.equal(await inspectProofVideo(blank, "video/webm"), "blank");
  assert.equal(await inspectProofVideo(work, "video/mp4"), "visible");
  assert.equal(await inspectProofVideo(Buffer.from("malformed"), "video/webm"), "invalid");
});

test("stored proof verification checks reservation metadata and rejects decoded blank footage", async (t) => {
  const clip = await fixtures(t);
  const blank = await clip("blank.webm", "color=c=black:size=192x108:rate=12", "libvpx-vp9");
  const work = await clip("work.webm", "testsrc2=size=192x108:rate=12", "libvpx-vp9");
  const allowed = proofObject(work);
  const rejected = proofObject(blank);
  const wrongType = proofObject(work, { type: "image/png" });
  const wrongLength = proofObject(work, { length: work.length - 1 });
  const wrongRange = proofObject(work, { total: work.length + 1 });
  assert.equal(await inspectProofObject(allowed.client, "proof-fixture", allowed.upload), "verified");
  assert.equal(await inspectProofObject(rejected.client, "proof-fixture", rejected.upload), "blank");
  for (const { client, upload } of [wrongType, wrongLength, wrongRange])
    assert.equal(await inspectProofObject(client, "proof-fixture", upload), "invalid");

  const missing = new S3ServiceException({ name: "AccessDenied", $fault: "client", $metadata: { httpStatusCode: 403 } });
  const errorClient = (failure: Error) => ({ async send() { throw failure; } }) as unknown as S3Client;
  assert.equal(await inspectProofObject(errorClient(missing), "proof-fixture", allowed.upload), "missing");
  assert.equal(await inspectProofObject(errorClient(new Error("transport failure")), "proof-fixture", allowed.upload), "unavailable");
});
