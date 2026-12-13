import { PROOF_VIDEO_MAX_BYTES } from "../lib/proofs";

export const TIMELAPSE_SECONDS = { camera: 120, screen: 30 };
const TIMELAPSE_FRAME_MS = 125;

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

export async function openCamera(choices: MediaTrackConstraints[], signal: AbortSignal): Promise<MediaStream> {
  const [preferred, ...alternates] = choices;
  signal.throwIfAborted();
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, ...preferred },
    });
  } catch (failure) {
    if (!alternates.length || !(failure instanceof DOMException) ||
      !["NotFoundError", "OverconstrainedError", "NotReadableError"].includes(failure.name)) throw failure;
    return openCamera(alternates, signal);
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

function jpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((image) => {
      if (image) resolve(image);
      else reject(new Error("Couldn't capture the image. Please try again."));
    }, "image/jpeg", 0.85);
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
  const { canvas, context } = captureCanvas(video, screen ? 1280 : 640, screen ? "shared screen" : "camera");
  const frames: Blob[] = [];
  const started = performance.now();
  while (!stopSampling.aborted && performance.now() - started < seconds * 1000 && frames.length < seconds) {
    drawVideoFrame(context, video, mirrored);
    frames.push(await jpeg(canvas));
    await wait(1000, stopSampling);
  }
  signal.throwIfAborted();
  if (frames.length < 2) throw new Error("Record for at least two seconds to make a time-lapse.");
  onProcessing();

  // A hidden tab can throttle the canvas stream and stretch the output timeline.
  await waitForVisiblePage(signal);
  signal.throwIfAborted();
  const stream = canvas.captureStream(24);
  try {
    const recording = startVideo(stream, signal, screen ? 1_100_000 : 650_000);
    const draw = async () => {
      for (const frame of frames) {
        signal.throwIfAborted();
        const image = await createImageBitmap(frame);
        try {
          context.drawImage(image, 0, 0);
        } finally {
          image.close();
        }
        await wait(TIMELAPSE_FRAME_MS, signal);
      }
      recording.stop();
    };
    const [file] = await Promise.all([recording.file, draw()]);
    return file;
  } finally {
    stopStream(stream);
  }
}
