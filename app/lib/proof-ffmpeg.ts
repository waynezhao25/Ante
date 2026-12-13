import { existsSync } from "node:fs";
import { join } from "node:path";

export function proofFfmpegPath() {
  const configured = process.env.ANTE_PROOF_FFMPEG_PATH?.trim();
  if (configured) return configured;
  const bundled = join(process.cwd(), "node_modules/@seydx/node-av-ffmpeg-lgpl-linux-x64/ffmpeg");
  return existsSync(bundled) ? bundled : "ffmpeg";
}
