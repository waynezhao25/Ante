"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, CaretsToAxisDashedVertical, Images, Monitor, Plus, SwitchCamera, Timer } from "lucide-react";
import { PROOF_PHOTO_MAX_BYTES, PROOF_VIDEO_MAX_BYTES } from "../lib/proofs";
import { saveProof } from "../pacts/actions";
import { Modal } from "./workspace-ui";
import {
  openCamera, recorderMimeType, SCREEN_SECONDS, startVideo, stopStream, submissionId, takePhoto, takeTimeLapse, TIMELAPSE_SECONDS,
} from "./proof-capture-media";

type CameraMode = "photo" | "timelapse";
type Mode = CameraMode | "screen";
type Phase = "choose" | "camera-permission" | "screen-permission" | "camera" | "timelapse" | "sampling" | "screen" | "processing";
type Capture = { controller: AbortController; stream?: MediaStream; finish?: () => void };
type Draft = { file: File; url: string; id: string; video: boolean; source: Mode | "gallery" };
const photos = ["image/jpeg", "image/png", "image/webp"];

export default function ProofCapture({ pactId, pactName, close, onSaved, proofChecksEnabled = false }: {
  pactId: string;
  pactName: string;
  close: () => void;
  onSaved: () => void;
  proofChecksEnabled?: boolean;
}) {
  const [capabilities, setCapabilities] = useState({ camera: false, timelapse: false, screen: false });
  const [phase, setPhase] = useState<Phase>("choose");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [mirrored, setMirrored] = useState(false);
  const [alternateCameras, setAlternateCameras] = useState<MediaTrackConstraints[]>([]);
  const camera = useRef<HTMLVideoElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const capture = useRef<Capture | null>(null);
  const preferredCamera = useRef<Partial<Record<CameraMode, string>>>({});
  const previewUrl = useRef<string | null>(null);
  const mounted = useRef(false);
  const saveInFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const hasCamera = typeof navigator.mediaDevices?.getUserMedia === "function";
    const canRecord = Boolean(recorderMimeType());
    setCapabilities({
      camera: hasCamera,
      timelapse: hasCamera && canRecord && typeof HTMLCanvasElement.prototype.captureStream === "function" &&
        typeof createImageBitmap === "function",
      screen: canRecord && typeof navigator.mediaDevices?.getDisplayMedia === "function",
    });
    return () => {
      mounted.current = false;
      capture.current?.controller.abort();
      capture.current = null;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  function clearDraft() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setDraft(null);
    setPreviewReady(false);
    setError("");
  }

  function showPreview(file: File, source: Draft["source"]) {
    clearDraft();
    const video = file.type.startsWith("video/");
    if (!file.size || file.size > (video ? PROOF_VIDEO_MAX_BYTES : PROOF_PHOTO_MAX_BYTES)) {
      setError(video ? "Choose a clip up to 12 MB." : "Choose a photo up to 5 MB.");
      return;
    }
    const id = submissionId();
    previewUrl.current = URL.createObjectURL(file);
    setDraft({ file, url: previewUrl.current, id, video, source });
  }

  function releaseCamera(session: Capture) {
    if (session.stream) stopStream(session.stream);
    if (camera.current) camera.current.srcObject = null;
  }

  function finishCapture(session: Capture) {
    if (capture.current !== session) return false;
    capture.current = null;
    session.controller.abort();
    releaseCamera(session);
    setPhase("choose");
    return true;
  }

  function captureFailed(session: Capture, failure: unknown, fallback: string) {
    if (!finishCapture(session)) return;
    setError(failure instanceof DOMException ? fallback : failure instanceof Error ? failure.message : fallback);
  }

  async function openCapture(mode: Mode, choices: MediaTrackConstraints[] = []) {
    if (capture.current) return;
    const session: Capture = { controller: new AbortController() };
    const { signal } = session.controller;
    capture.current = session;
    setError("");
    setPhase(mode === "screen" ? "screen-permission" : "camera-permission");
    setAlternateCameras([]);
    try {
      const stream = mode === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({
          audio: false,
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15, max: 15 } },
        })
        : await openCamera([
          ...choices,
          ...(preferredCamera.current[mode] ? [{ deviceId: { exact: preferredCamera.current[mode] } }] : []),
          { facingMode: { ideal: mode === "timelapse" ? "user" : "environment" } },
        ], signal);
      if (signal.aborted) {
        stopStream(stream);
        return;
      }
      session.stream = stream;
      signal.addEventListener("abort", () => stopStream(stream), { once: true });
      const [track] = stream.getVideoTracks();
      if (!track || track.readyState === "ended") throw new Error("No video source is available. Try again.");
      track.addEventListener("ended", () => {
        if (session.finish) session.finish();
        else captureFailed(session, undefined, "The camera stopped. Open it again or choose a photo.");
      }, { once: true, signal });

      if (mode === "screen") {
        const recording = startVideo(new MediaStream([track]), signal);
        session.finish = () => {
          recording.stop();
          releaseCamera(session);
          setPhase("processing");
        };
        const timer = window.setTimeout(session.finish, SCREEN_SECONDS * 1000);
        const clearTimer = () => window.clearTimeout(timer);
        signal.addEventListener("abort", clearTimer, { once: true });
        setPhase("screen");
        try {
          const file = await recording.file;
          if (finishCapture(session)) showPreview(file, "screen");
        } finally {
          clearTimer();
          signal.removeEventListener("abort", clearTimer);
        }
      } else {
        const preview = camera.current;
        if (!preview) throw new Error("The camera preview couldn't open. Try choosing a photo.");
        preview.srcObject = stream;
        await preview.play();
        if (signal.aborted) return;
        setPhase(mode === "photo" ? "camera" : "timelapse");

        const settings = track.getSettings();
        preferredCamera.current[mode] = settings.deviceId;
        void navigator.mediaDevices.enumerateDevices().then((devices) => {
          if (signal.aborted) return;
          const cameras = devices.filter((device) => device.kind === "videoinput" && device.deviceId);
          const currentId = settings.deviceId ?? cameras.find((device) => device.label === track.label)?.deviceId;
          preferredCamera.current[mode] = currentId;
          const currentIndex = cameras.findIndex((device) => device.deviceId === currentId);
          if (cameras.length < 2 || currentIndex < 0) return;
          const nextDevice = cameras[(currentIndex + 1) % cameras.length];
          const nextFacing = settings.facingMode === "user" ? "environment"
            : settings.facingMode === "environment" ? "user" : undefined;
          setAlternateCameras([
            ...(nextFacing ? [{ facingMode: { exact: nextFacing } }] : []),
            { deviceId: { exact: nextDevice.deviceId } },
          ]);
        }).catch(() => {});
      }
    } catch (failure) {
      captureFailed(session, failure, mode === "screen"
        ? "Screen sharing didn’t start. Choose a window or tab to record, or try a photo."
        : "The camera didn’t open. Check camera permission or choose a photo.");
    }
  }

  function switchCamera() {
    const session = capture.current;
    if (!session || !alternateCameras.length || (phase !== "camera" && phase !== "timelapse")) return;
    const mode = phase === "camera" ? "photo" : "timelapse";
    finishCapture(session);
    void openCapture(mode, alternateCameras);
  }

  async function capturePhoto() {
    const session = capture.current;
    if (!session || !camera.current) return;
    setPhase("processing");
    try {
      const file = await takePhoto(camera.current, mirrored);
      if (finishCapture(session)) showPreview(file, "photo");
    } catch (failure) {
      captureFailed(session, failure, "Couldn't capture the photo. Please try again.");
    }
  }

  async function recordTimeLapse() {
    const session = capture.current;
    if (!session || !camera.current) return;
    const stop = new AbortController();
    session.finish = () => stop.abort();
    const { signal } = session.controller;
    signal.addEventListener("abort", session.finish, { once: true });
    setPhase("sampling");
    try {
      const file = await takeTimeLapse(camera.current, mirrored, signal, stop.signal, () => {
        releaseCamera(session);
        setPhase("processing");
      });
      if (finishCapture(session)) showPreview(file, "timelapse");
    } catch (failure) {
      captureFailed(session, failure, "Couldn't make the time-lapse. Please try again.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !previewReady || saveInFlight.current) return;
    const data = new FormData(event.currentTarget);
    data.set("media", draft.file);
    data.set("submissionId", draft.id);
    saveInFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const failure = await saveProof(pactId, data);
      if (!mounted.current) return;
      if (failure) setError(failure);
      else onSaved();
    } catch {
      if (mounted.current) setError("Couldn’t confirm the save. Try saving this proof again.");
    } finally {
      saveInFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function previewFailed() {
    if (saveInFlight.current) return;
    clearDraft();
    setError("Couldn't preview this file. Try capturing it again or choose another photo.");
  }

  const live = phase === "camera-permission" || phase === "camera" || phase === "timelapse" || phase === "sampling";
  const phaseNote = phase === "camera-permission" || phase === "screen-permission" ? "Waiting for browser permission…"
    : phase === "screen" ? `Recording without audio · Up to ${SCREEN_SECONDS} seconds`
      : phase === "sampling" ? `Capturing one frame per second · Up to ${TIMELAPSE_SECONDS / 60} minutes`
        : phase === "processing" ? "Preparing your preview…" : "";

  return (
    <Modal title={`Submit proof · ${pactName}`} close={close} dismissDisabled={saving}>
      <form onSubmit={submit}>
        <section className="proof-capture" aria-label="Proof media">
          <input
            ref={gallery}
            type="file"
            accept={photos.join(",")}
            hidden
            aria-label="Choose a proof photo"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file) return;
              if (photos.includes(file.type)) showPreview(file, "gallery");
              else setError("Choose a JPEG, PNG or WebP photo.");
            }}
          />
          <video ref={camera} className={`proof-image proof-camera${mirrored ? " mirrored" : ""}`}
          muted playsInline hidden={!live} aria-label="Live camera preview" />
          {draft ? (
            <>
              {draft.video ? (
                <video className="proof-image" src={draft.url} controls muted playsInline preload="metadata"
                  aria-label="Your proof video preview" onLoadedMetadata={() => setPreviewReady(true)} onError={previewFailed} />
              ) : (
                <img className="proof-image" src={draft.url} alt="Your proof photo preview"
                  onLoad={() => setPreviewReady(true)} onError={previewFailed} />
              )}
              <div className="proof-capture-actions">
                {draft.source === "photo" && (
                  <button type="button" className="button secondary" disabled={saving} onClick={() => {
                    clearDraft();
                    void openCapture("photo");
                  }}>Retake photo</button>
                )}
                <button type="button" className="button secondary" disabled={saving} onClick={clearDraft}>Discard preview</button>
              </div>
            </>
          ) : phase === "choose" ? (
            <>
              <h3>Photo or video proof</h3>
              <div className="proof-sources">
                <button type="button" className="button secondary" onClick={() => gallery.current?.click()}><Images size={17} /> Choose photo</button>
                <button type="button" className="button secondary" disabled={!capabilities.camera} onClick={() => void openCapture("photo")}><Camera size={17} /> Take photo</button>
                <button type="button" className="button secondary" disabled={!capabilities.timelapse} onClick={() => void openCapture("timelapse")}><Timer size={17} /> Camera time-lapse</button>
                <button type="button" className="button secondary" disabled={!capabilities.screen} onClick={() => void openCapture("screen")}><Monitor size={17} /> Record screen</button>
              </div>
              <p className="proof-capture-note">JPEG, PNG or WebP up to 5 MB. Recordings are silent. Screen recording requires a supported desktop browser.</p>
            </>
          ) : (
            <>
              {phaseNote && <p className="proof-capture-note" role="status">{phaseNote}</p>}
              {(phase === "camera" || phase === "timelapse") && (
                <div className="proof-capture-actions camera-options">
                  {alternateCameras.length > 0 && (
                    <button type="button" className="button secondary" onClick={switchCamera}>
                      <SwitchCamera size={16} aria-hidden="true" /> Switch camera
                    </button>
                  )}
                  <button type="button" className="button secondary mirror-camera" aria-pressed={mirrored}
                    onClick={() => setMirrored((current) => !current)}>
                    <CaretsToAxisDashedVertical size={16} aria-hidden="true" /> Mirror image
                  </button>
                </div>
              )}
              <div className="proof-capture-actions">
                <button type="button" className="button secondary" onClick={() => capture.current && finishCapture(capture.current)}>Cancel capture</button>
                {phase === "camera" && <button type="button" className="button primary" onClick={() => void capturePhoto()}>Capture photo</button>}
                {phase === "timelapse" && <button type="button" className="button primary" onClick={() => void recordTimeLapse()}>Start time-lapse</button>}
                {(phase === "sampling" || phase === "screen") && (
                  <button type="button" className="button primary" onClick={() => capture.current?.finish?.()}>Stop recording</button>
                )}
              </div>
            </>
          )}
        </section>

        <label>Title <span className="muted">(optional)</span><input name="title" maxLength={120} disabled={saving} /></label>
        <label>Note <span className="muted">(optional)</span><textarea name="explanation" rows={3} maxLength={5000} disabled={saving} /></label>
        <p className="form-note">Review your preview before you save. Only members of this pact can view your saved proof.</p>
        {proofChecksEnabled && <p className="form-note">Ante sends your photo or a few video frames to OpenAI for the proof check.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" disabled={saving} onClick={close}>Cancel</button>
          <button className="button primary" type="submit" disabled={!previewReady || saving}>
            <Plus size={17} /> {saving ? "Saving proof…" : "Save proof"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
