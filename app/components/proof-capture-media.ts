import {
  BLANK_PROOF_VIDEO_ERROR, PROOF_FRAME_HEIGHT, PROOF_FRAME_WIDTH,
  frameHasVisibleDetail, proofVideoIsBlank, sampleFrameIndices,
} from "../lib/proof-video-content";
import { PROOF_VIDEO_MAX_BYTES } from "../lib/proofs";

export const TIMELAPSE_SECONDS = { camera: 120, screen: 30 };
export const TIMELAPSE_RESOLUTION = { width: { ideal: 1920 }, height: { ideal: 1080 } };
const TIMELAPSE_PLAYBACK_FPS = 30;
const TIMELAPSE_FRAME_MS = 1000 / TIMELAPSE_PLAYBACK_FPS;
const TIMELAPSE_CAPTURE_MS = TIMELAPSE_FRAME_MS * 8;
const TIMELAPSE_VIDEO_BITRATE = 4_000_000;
const TIMELAPSE_JPEG_BUFFER_BYTES = 48 * 1024 * 1024;
const cameraTimeLapseConstraints = {
  ...TIMELAPSE_RESOLUTION,
  resizeMode: { ideal: "none" },
  focusMode: { ideal: "continuous" },
};

export function submissionId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function recorderMimeType() {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/mp4;codecs=avc1", "video/mp4"]
    .find((type) => MediaRecorder.isTypeSupported(type));
}

export function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export async function openCamera(
  choices: MediaTrackConstraints[], signal: AbortSignal, mode: "photo" | "timelapse",
): Promise<MediaStream> {
  const [preferred, ...alternates] = choices;
  const resolution = mode === "timelapse" ? cameraTimeLapseConstraints : {
    width: { ideal: 1280 }, height: { ideal: 720 },
  };
  signal.throwIfAborted();
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...resolution, ...preferred },
    });
  } catch (failure) {
    if (!alternates.length || !(failure instanceof DOMException) ||
      !["NotFoundError", "OverconstrainedError", "NotReadableError"].includes(failure.name)) throw failure;
    return openCamera(alternates, signal, mode);
  }
}

function drawVideoFrame(context: CanvasRenderingContext2D, video: HTMLVideoElement, mirrored: boolean) {
  const { width, height } = context.canvas;
  context.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? width : 0, 0);
  context.drawImage(video, 0, 0, width, height);
  context.resetTransform();
}

function captureCanvas(video: HTMLVideoElement, maxEdge: number, source = "camera") {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2)
    throw new Error(`The ${source} is still getting ready. Try again in a moment.`);
  const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.floor(video.videoWidth * scale / 2) * 2);
  canvas.height = Math.max(2, Math.floor(video.videoHeight * scale / 2) * 2);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser couldn't capture an image. Try uploading a photo.");
  return { canvas, context };
}

function jpeg(canvas: HTMLCanvasElement, quality = 0.85) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((image) => {
      if (image) resolve(image);
      else reject(new Error("Couldn't capture the image. Please try again."));
    }, "image/jpeg", quality);
  });
}

export async function takePhoto(video: HTMLVideoElement, mirrored: boolean) {
  const { canvas, context } = captureCanvas(video, 1600);
  drawVideoFrame(context, video, mirrored);
  return new File([await jpeg(canvas)], "camera-proof.jpg", { type: "image/jpeg" });
}

function wait(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = window.setTimeout(done, milliseconds);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

function waitForVisiblePage(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (!document.hidden || signal.aborted) return resolve();
    document.addEventListener("visibilitychange", finish);
    signal.addEventListener("abort", finish, { once: true });
    function finish() {
      if (document.hidden && !signal.aborted) return;
      document.removeEventListener("visibilitychange", finish);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}

function startVideo(stream: MediaStream, signal: AbortSignal, videoBitsPerSecond: number) {
  const mimeType = recorderMimeType();
  if (!mimeType) throw new Error("Video recording is unavailable in this browser. Try a photo.");
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond });
  const type = mimeType.split(";")[0];
  const chunks: Blob[] = [];
  let bytes = 0;
  let tooLarge = false;

  function stop() {
    if (recorder.state !== "inactive") recorder.stop();
  }

  const file = new Promise<File>((resolve, reject) => {
    signal.throwIfAborted();
    recorder.ondataavailable = ({ data }) => {
      bytes += data.size;
      if (bytes > PROOF_VIDEO_MAX_BYTES) {
        tooLarge = true;
        stop();
      } else if (data.size) {
        chunks.push(data);
      }
    };
    recorder.onerror = () => {
      reject(new Error("Couldn't record this clip. Please try again or upload a photo."));
      stop();
    };
    recorder.onstop = () => {
      if (signal.aborted) reject(signal.reason);
      else if (tooLarge) reject(new Error("This clip is over 12 MB. Try a shorter recording."));
      else if (!bytes) reject(new Error("No video was recorded. Try capturing a slightly longer clip."));
      else resolve(new File(chunks, type === "video/mp4" ? "proof.mp4" : "proof.webm", { type }));
    };
    recorder.start(250);
    signal.addEventListener("abort", stop, { once: true });
  }).finally(() => signal.removeEventListener("abort", stop));

  return { file, stop };
}

async function prepareTimeLapseEncoder(canvas: HTMLCanvasElement, contentHint: "detail" | "text") {
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat, getFirstEncodableVideoCodec } =
    await import("mediabunny");
  const frameRate = TIMELAPSE_PLAYBACK_FPS;
  const bitrate = TIMELAPSE_VIDEO_BITRATE;
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "vp8"], {
    width: canvas.width, height: canvas.height, frameRate, bitrate,
  });
  if (!codec) return null;

  const target = new BufferTarget();
  const format = codec === "avc" ? new Mp4OutputFormat() : new WebMOutputFormat();
  const output = new Output({ format, target });
  const input = new CanvasSource(canvas, { codec, bitrate, latencyMode: "quality", contentHint });
  output.addVideoTrack(input, { frameRate });
  return { output, input, target, format };
}

export async function takeTimeLapse(
  video: HTMLVideoElement,
  source: keyof typeof TIMELAPSE_SECONDS,
  mirrored: boolean,
  signal: AbortSignal,
  stopSampling: AbortSignal,
  onProcessing: () => void,
) {
  const screen = source === "screen";
  const seconds = TIMELAPSE_SECONDS[source];
  const contentHint = screen ? "text" : "detail";
  const { canvas, context } = captureCanvas(video, TIMELAPSE_RESOLUTION.width.ideal, screen ? "shared screen" : "camera");
  const detailCanvas = document.createElement("canvas");
  detailCanvas.width = PROOF_FRAME_WIDTH;
  detailCanvas.height = PROOF_FRAME_HEIGHT;
  const detailContext = detailCanvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!detailContext) throw new Error("Couldn't check this recording. Try recording it again.");

  const hasDetail = (frame: CanvasImageSource) => {
    detailContext.drawImage(frame, 0, 0, PROOF_FRAME_WIDTH, PROOF_FRAME_HEIGHT);
    return frameHasVisibleDetail(detailContext.getImageData(0, 0, PROOF_FRAME_WIDTH, PROOF_FRAME_HEIGHT).data);
  };

  async function sampleFrames(append: (index: number, slot: number) => Promise<number | void>) {
    const started = performance.now();
    const deadline = started + seconds * 1000;
    let count = 0;
    let slot = 0;
    let stride = 1;
    while (!stopSampling.aborted && performance.now() < deadline) {
      drawVideoFrame(context, video, mirrored);
      stride = (await append(count, slot)) ?? stride;
      count++;

      // Keep the original cadence even if encoding a frame took longer than expected.
      const nextSlot = Math.max(slot + 1, Math.ceil((performance.now() - started) / TIMELAPSE_CAPTURE_MS));
      slot = Math.ceil(nextSlot / stride) * stride;
      const nextCapture = Math.min(deadline, started + slot * TIMELAPSE_CAPTURE_MS);
      await wait(Math.ceil(nextCapture - performance.now()), stopSampling);
    }
    signal.throwIfAborted();
    if (count < 2 || performance.now() - started < 2000) {
      throw new Error("Record for at least two seconds to make a time-lapse.");
    }
    onProcessing();
  }

  const encoder = typeof VideoEncoder !== "undefined"
    ? await prepareTimeLapseEncoder(canvas, contentHint).catch(() => null) : null;
  signal.throwIfAborted();
  if (encoder) {
    const { output, input, target, format } = encoder;
    const frameDuration = TIMELAPSE_FRAME_MS / 1000;
    try {
      await output.start();
      const detail: boolean[] = [];
      await sampleFrames((index) => {
        detail.push(hasDetail(canvas));
        return input.add(index * frameDuration, frameDuration);
      });
      if (proofVideoIsBlank(sampleFrameIndices(detail.length).map((index) => detail[index]))) {
        throw new Error(BLANK_PROOF_VIDEO_ERROR);
      }
      await output.finalize();
      signal.throwIfAborted();
      const bytes = target.buffer;
      if (!bytes?.byteLength) throw new Error("No video was recorded. Try capturing a slightly longer clip.");
      if (bytes.byteLength > PROOF_VIDEO_MAX_BYTES) throw new Error("This clip is over 12 MB. Try a shorter recording.");
      return new File([bytes], `proof${format.fileExtension}`, { type: format.mimeType });
    } finally {
      if (output.state !== "finalized") await output.cancel();
    }
  }

  let frames: { slot: number; image: Blob }[] = [];
  let bufferedBytes = 0;
  let stride = 1;
  await sampleFrames(async (_, slot) => {
    const image = await jpeg(canvas, 0.98);
    frames.push({ slot, image });
    bufferedBytes += image.size;
    // Thin the entire recording evenly if the browser has to buffer decoded frames as JPEGs.
    while (bufferedBytes > TIMELAPSE_JPEG_BUFFER_BYTES && frames.length > 1) {
      stride *= 2;
      frames = frames.filter((frame) => frame.slot % stride === 0);
      bufferedBytes = frames.reduce((total, frame) => total + frame.image.size, 0);
    }
    return stride;
  });

  const detail: boolean[] = [];
  for (const index of sampleFrameIndices(frames.length)) {
    signal.throwIfAborted();
    const image = await createImageBitmap(frames[index].image);
    try {
      detail.push(hasDetail(image));
    } finally {
      image.close();
    }
  }
  signal.throwIfAborted();
  if (proofVideoIsBlank(detail)) throw new Error(BLANK_PROOF_VIDEO_ERROR);

  // A hidden tab can throttle the canvas stream and stretch the output timeline.
  await waitForVisiblePage(signal);
  signal.throwIfAborted();
  const stream = canvas.captureStream(TIMELAPSE_PLAYBACK_FPS);
  try {
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    if (track && "contentHint" in track) track.contentHint = contentHint;
    const recording = startVideo(stream, signal, TIMELAPSE_VIDEO_BITRATE);
    const draw = async () => {
      const started = performance.now();
      for (const [index, frame] of frames.entries()) {
        signal.throwIfAborted();
        const image = await createImageBitmap(frame.image);
        try {
          const when = started + index * TIMELAPSE_FRAME_MS;
          if (when > performance.now()) await wait(Math.ceil(when - performance.now()), signal);
          signal.throwIfAborted();
          context.drawImage(image, 0, 0);
          track?.requestFrame?.();
        } finally {
          image.close();
        }
      }
      await wait(TIMELAPSE_FRAME_MS, signal);
      recording.stop();
    };
    const [file] = await Promise.all([recording.file, draw()]);
    return file;
  } finally {
    stopStream(stream);
  }
}
