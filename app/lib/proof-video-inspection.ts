import "server-only";

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ProofContentType } from "./proof-media";
import { proofFfmpegPath } from "./proof-ffmpeg";
import { PROOF_VIDEO_MAX_BYTES } from "./proofs";
import {
  PROOF_FRAME_HEIGHT, PROOF_FRAME_WIDTH, frameHasVisibleDetail, proofVideoIsBlank, sampleFrameIndices,
} from "./proof-video-content";

const run = promisify(execFile);
const frameBytes = PROOF_FRAME_WIDTH * PROOF_FRAME_HEIGHT * 3;
const framesPerSecond = 12;
const maxFrames = framesPerSecond * 30;

type Inspection = "blank" | "invalid" | "visible" | "unavailable";

function invalidInput(error: unknown) {
  if (!(error instanceof Error) || !("stderr" in error)) return false;
  // Unsupported codecs, exhausted resources and other uncertain failures can be retried.
  return /EBML header parsing failed|moov atom not found|Invalid data found when processing input|matches no streams/i
    .test(String(error.stderr));
}

export async function inspectProofVideo(bytes: Buffer, contentType: ProofContentType): Promise<Inspection> {
  if ((contentType !== "video/mp4" && contentType !== "video/webm") || !bytes.length || bytes.length > PROOF_VIDEO_MAX_BYTES)
    return "invalid";

  let dir: string | undefined;
  try {
    const ffmpeg = proofFfmpegPath();
    dir = await mkdtemp(join(tmpdir(), "ante-proof-inspection-"));
    const input = join(dir, "clip");
    await writeFile(input, bytes);
    const { stdout } = await run(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
      "-protocol_whitelist", "file,pipe", "-max_alloc", "67108864",
      "-threads", "1", "-filter_threads", "1", "-max_pixels", "4000000",
      "-f", contentType === "video/mp4" ? "mov" : "matroska", "-i", input,
      "-map", "0:V:0", "-an", "-sn", "-dn",
      "-vf", `fps=${framesPerSecond},scale=${PROOF_FRAME_WIDTH}:${PROOF_FRAME_HEIGHT}:flags=area`,
      "-frames:v", String(maxFrames + 1), "-threads", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], { encoding: "buffer", timeout: 7500, maxBuffer: frameBytes * (maxFrames + 1), killSignal: "SIGKILL" });
    if (!stdout.length) return "invalid";
    if (stdout.length % frameBytes) return "unavailable";
    const totalFrames = stdout.length / frameBytes;
    if (totalFrames > maxFrames) return "invalid";
    const seed = createHash("sha256").update(bytes).digest();
    let stratum = 0;
    const samples = sampleFrameIndices(totalFrames, () => seed[stratum++] / 256).map((index) =>
      frameHasVisibleDetail(stdout.subarray(index * frameBytes, (index + 1) * frameBytes)));
    return proofVideoIsBlank(samples) ? "blank" : "visible";
  } catch (error) {
    return invalidInput(error) ? "invalid" : "unavailable";
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
