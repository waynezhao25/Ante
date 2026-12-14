"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Grid } from "@astryxdesign/core/Grid";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Camera, CaretsToAxisDashedVertical, Images, Monitor, Plus, SwitchCamera, Timer } from "lucide-react";
import { BLANK_PROOF_VIDEO_ERROR } from "../lib/proof-video-content";
import { PROOF_PHOTO_MAX_BYTES, PROOF_VIDEO_MAX_BYTES } from "../lib/proofs";
import { beginProofUpload, finalizeProofUpload, saveProof } from "../pacts/actions";
import { Modal } from "./workspace-ui";
import {
  openCamera, recorderMimeType, stopStream, submissionId, takePhoto, takeTimeLapse, TIMELAPSE_RESOLUTION, TIMELAPSE_SECONDS,
} from "./proof-capture-media";

type CameraMode = "photo" | "timelapse";
type Mode = CameraMode | "screen";
type TimeLapseMode = Exclude<Mode, "photo">;
type Phase = "choose" | "camera-permission" | "screen-permission" | "camera" | "timelapse" | "sampling" | "screen" | "processing";
type Capture = { controller: AbortController; stream?: MediaStream; finish?: () => void };
type DiscardIntent = "close" | "reset" | "refilm";
type Draft = { file: File; url: string; id: string; video: boolean; source: Mode | "gallery" };
const photos = ["image/jpeg", "image/png", "image/webp"];

// Astryx forwards the native input ref but only TextArea exposes htmlMaxLength.
function setTitleLimit(input: HTMLInputElement | null) {
  if (input) input.maxLength = 120;
}

function ProofDetails({ saving }: { saving: boolean }) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");

  return (
    <FormLayout style={{ marginBlockStart: "var(--space-4)" }}>
      <TextInput
        ref={setTitleLimit}
        label="Title"
        htmlName="title"
        value={title}
        onChange={setTitle}
        isOptional
        isDisabled={saving}
      />
      <TextArea
        label="Note"
        htmlName="explanation"
        rows={3}
        htmlMaxLength={5000}
        value={note}
        onChange={setNote}
        isOptional
        isDisabled={saving}
      />
    </FormLayout>
  );
}

export default function ProofCapture({ pactId, pactName, close, onSaved, proofChecksEnabled = false, directUploads = false }: {
  pactId: string;
  pactName: string;
  close: () => void;
  onSaved: () => void;
  proofChecksEnabled?: boolean;
  directUploads?: boolean;
}) {
  const [capabilities, setCapabilities] = useState({ camera: false, timelapse: false, screen: false });
  const [phase, setPhase] = useState<Phase>("choose");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [discardIntent, setDiscardIntent] = useState<DiscardIntent | null>(null);
  const [error, setError] = useState("");
  const [blankRecording, setBlankRecording] = useState<TimeLapseMode | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const [alternateCameras, setAlternateCameras] = useState<MediaTrackConstraints[]>([]);
  const camera = useRef<HTMLVideoElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const recordAgain = useRef<HTMLButtonElement>(null);
  const capture = useRef<Capture | null>(null);
  const recordingStartedAt = useRef(0);
  const preferredCamera = useRef<Partial<Record<CameraMode, string>>>({});
  const previewUrl = useRef<string | null>(null);
  const mounted = useRef(false);
  const saveInFlight = useRef(false);
  const attemptedUpload = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    const hasCamera = typeof navigator.mediaDevices?.getUserMedia === "function";
    const canRecordTimeLapse = typeof VideoEncoder !== "undefined" || (
      Boolean(recorderMimeType()) && typeof HTMLCanvasElement.prototype.captureStream === "function" &&
      typeof createImageBitmap === "function"
    );
    setCapabilities({
      camera: hasCamera,
      timelapse: hasCamera && canRecordTimeLapse,
      screen: canRecordTimeLapse && typeof navigator.mediaDevices?.getDisplayMedia === "function",
    });
    return () => {
      mounted.current = false;
      capture.current?.controller.abort();
      capture.current = null;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== "sampling") return;
    const start = recordingStartedAt.current;
    const timer = window.setInterval(() => {
      const seconds = Math.floor((performance.now() - start) / 1000);
      setElapsedSeconds(Math.min(seconds, TIMELAPSE_SECONDS.camera));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (blankRecording) recordAgain.current?.focus();
  }, [blankRecording]);

  function clearDraft() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setDraft(null);
    setPreviewReady(false);
    setBlankRecording(null);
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

  function releaseSource(session: Capture) {
    if (session.stream) stopStream(session.stream);
    if (camera.current) camera.current.srcObject = null;
  }

  function finishCapture(session: Capture) {
    if (capture.current !== session) return false;
    capture.current = null;
    session.controller.abort();
    releaseSource(session);
    setPhase("choose");
    return true;
  }

  function discard(intent: DiscardIntent) {
    setDiscardIntent(null);
    if (intent === "close") {
      close();
      return;
    }
    if (capture.current) finishCapture(capture.current);
    clearDraft();
    if (intent === "refilm" && blankRecording) void openCapture(blankRecording);
  }

  function requestDiscard(intent: DiscardIntent) {
    if (saveInFlight.current) return;
    const recording = phase === "sampling" || phase === "screen" ||
      (phase === "processing" && Boolean(capture.current?.finish));
    if (recording || draft?.video) setDiscardIntent(intent);
    else discard(intent);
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
    setBlankRecording(null);
    setError("");
    setPhase(mode === "screen" ? "screen-permission" : "camera-permission");
    setAlternateCameras([]);
    try {
      const stream = mode === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({
          audio: false,
          video: { ...TIMELAPSE_RESOLUTION, frameRate: { ideal: 15, max: 15 } },
        })
        : await openCamera([
          ...choices,
          ...(preferredCamera.current[mode] ? [{ deviceId: { exact: preferredCamera.current[mode] } }] : []),
          { facingMode: { ideal: mode === "timelapse" ? "user" : "environment" } },
        ], signal, mode);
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
        else captureFailed(session, undefined, mode === "screen"
          ? "Screen sharing stopped. Start it again or choose a photo."
          : "The camera stopped. Open it again or choose a photo.");
      }, { once: true, signal });

      if (mode === "screen") {
        const preview = document.createElement("video");
        preview.muted = true;
        preview.playsInline = true;
        preview.srcObject = stream;
        try {
          await preview.play();
          if (!signal.aborted) await recordTimeLapse(session, preview, "screen");
        } finally {
          preview.srcObject = null;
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

  async function recordTimeLapse(session: Capture, video: HTMLVideoElement, mode: TimeLapseMode) {
    const stop = new AbortController();
    session.finish = () => stop.abort();
    const { signal } = session.controller;
    signal.addEventListener("abort", session.finish, { once: true });
    if (mode === "timelapse") {
      recordingStartedAt.current = performance.now();
      setElapsedSeconds(0);
    }
    setPhase(mode === "screen" ? "screen" : "sampling");
    try {
      const source = mode === "screen" ? "screen" : "camera";
      const file = await takeTimeLapse(video, source, source === "camera" && mirrored, signal, stop.signal, () => {
        releaseSource(session);
        setPhase("processing");
      });
      if (finishCapture(session)) showPreview(file, mode);
    } catch (failure) {
      if (failure instanceof Error && failure.message === BLANK_PROOF_VIDEO_ERROR) {
        if (finishCapture(session)) setBlankRecording(mode);
      } else {
        captureFailed(session, failure, "Couldn't make the time-lapse. Please try again.");
      }
    }
  }

  async function uploadProof(attachment: Draft, data: FormData) {
    const title = String(data.get("title") ?? "");
    const explanation = String(data.get("explanation") ?? "");
    const finalize = () => finalizeProofUpload(pactId, attachment.id, title, explanation);

    if (attemptedUpload.current === attachment.id) {
      const retry = await finalize();
      if (retry.status === "saved") return null;
      if (retry.status !== "missing") return retry.error ?? "Couldn't confirm this upload. Try saving again.";
    }

    const { file } = attachment;
    const grant = await beginProofUpload(pactId, attachment.id, file.type, file.size);
    if (grant.status === "saved") return null;
    if (grant.status !== "upload") return grant.error ?? "Couldn't prepare this upload. Try saving again.";

    attemptedUpload.current = attachment.id;
    const response = await fetch(grant.url, {
      method: "PUT",
      body: file,
      credentials: "omit",
      redirect: "error",
      headers: { "Content-Type": file.type, "If-None-Match": "*" },
    });
    if (!response.ok && response.status !== 409 && response.status !== 412)
      return "Couldn't upload this file. Try saving again.";

    const result = await finalize();
    return result.status === "saved" ? null : result.error ?? "Couldn't confirm this upload. Try saving again.";
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !previewReady || blankRecording || saveInFlight.current) return;
    const data = new FormData(event.currentTarget);
    if (!directUploads) {
      data.set("media", draft.file);
      data.set("submissionId", draft.id);
    }
    saveInFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const failure = directUploads ? await uploadProof(draft, data) : await saveProof(pactId, data);
      if (!mounted.current) return;
      if (failure === BLANK_PROOF_VIDEO_ERROR && (draft.source === "timelapse" || draft.source === "screen")) {
        setBlankRecording(draft.source);
      } else if (failure) setError(failure);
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
  const largePreview = phase === "timelapse" || phase === "sampling" || draft?.source === "timelapse";
  const elapsed = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")}`;
  const phaseNote = phase === "camera-permission" || phase === "screen-permission" ? "Waiting for browser permission…"
    : phase === "screen" ? `Capturing screen time-lapse · Up to ${TIMELAPSE_SECONDS.screen} seconds`
      : phase === "sampling" ? `Recording time-lapse · Up to ${TIMELAPSE_SECONDS.camera / 60} minutes`
        : phase === "processing" ? "Preparing your preview…" : "";

  return (
    <>
      <Modal title={`Submit proof · ${pactName}`} close={() => requestDiscard("close")} dismissDisabled={saving}
        dismissOnBackdrop={false} width={largePreview ? 864 : 580} className={largePreview ? "proof-time-lapse-dialog" : undefined}>
        <form onSubmit={submit} aria-busy={saving}>
          {blankRecording && (
            <div className="proof-retake">
              <div role="alert">
                <strong>Your recording is mostly blank.</strong>
                <p>{blankRecording === "screen"
                  ? "Share the tab or window with your work and keep it visible while recording."
                  : "Keep your work visible in the camera frame while recording."}</p>
              </div>
              <Button ref={recordAgain} type="button" label="Record again" variant="primary"
                onClick={() => requestDiscard("refilm")} />
            </div>
          )}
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
            <div className="proof-camera-frame" hidden={!live}>
              <video ref={camera} className={`proof-image proof-camera${mirrored ? " mirrored" : ""}`}
                muted playsInline aria-label="Live camera preview" />
              {phase === "sampling" && (
                <span className="proof-camera-timer" role="timer" aria-label="Time-lapse elapsed time">
                  {elapsed}
                </span>
              )}
            </div>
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
                    <Button label="Retake photo" isDisabled={saving} onClick={() => {
                      clearDraft();
                      void openCapture("photo");
                    }} />
                  )}
                  <Button
                    label={draft.video ? "Discard recording" : "Discard preview"}
                    isDisabled={saving}
                    onClick={() => requestDiscard("reset")}
                  />
                </div>
              </>
            ) : phase === "choose" ? (
              <>
                <h3>Photo or video proof</h3>
                <Grid columns={{ minWidth: 188, max: 2 }} gap={2}>
                  <Button
                    label="Choose photo"
                    icon={<Images size={16} aria-hidden="true" />}
                    onClick={() => gallery.current?.click()}
                  />
                  <Button
                    label="Take photo"
                    icon={<Camera size={16} aria-hidden="true" />}
                    isDisabled={!capabilities.camera}
                    onClick={() => void openCapture("photo")}
                  />
                  <Button
                    label="Camera time-lapse"
                    icon={<Timer size={16} aria-hidden="true" />}
                    isDisabled={!capabilities.timelapse}
                    onClick={() => void openCapture("timelapse")}
                  />
                  <Button
                    label="Screen time-lapse"
                    icon={<Monitor size={16} aria-hidden="true" />}
                    isDisabled={!capabilities.screen}
                    onClick={() => void openCapture("screen")}
                  />
                </Grid>
                <p className="proof-capture-note">JPEG, PNG or WebP up to 5 MB. Recordings are silent. Screen recording requires a supported desktop browser.</p>
              </>
            ) : (
              <>
                {phaseNote && <p className="proof-capture-note" role="status">{phaseNote}</p>}
                {(phase === "camera" || phase === "timelapse") && (
                  <div className="proof-capture-actions camera-options">
                    {alternateCameras.length > 0 && (
                      <Button
                        label="Switch camera"
                        icon={<SwitchCamera size={16} aria-hidden="true" />}
                        onClick={switchCamera}
                      />
                    )}
                    <ToggleButton
                      label="Mirror image"
                      icon={<CaretsToAxisDashedVertical size={16} aria-hidden="true" />}
                      isPressed={mirrored}
                      onPressedChange={setMirrored}
                    />
                  </div>
                )}
                <div className="proof-capture-actions">
                  <Button label="Cancel capture" onClick={() => requestDiscard("reset")} />
                  {phase === "camera" && (
                    <Button label="Capture photo" variant="primary" onClick={() => void capturePhoto()} />
                  )}
                  {phase === "timelapse" && (
                    <Button label="Start time-lapse" variant="primary" onClick={() => {
                      if (capture.current && camera.current) void recordTimeLapse(capture.current, camera.current, "timelapse");
                    }} />
                  )}
                  {(phase === "sampling" || phase === "screen") && (
                    <Button label="Stop recording" variant="primary" onClick={() => capture.current?.finish?.()} />
                  )}
                </div>
              </>
            )}
          </section>

          <ProofDetails saving={saving} />
          <p className="form-note">Review your preview before you save. Only members of this pact can view your saved proof.</p>
          {proofChecksEnabled && <p className="form-note">Ante sends your photo or a few video frames to OpenAI for the proof check.</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <Button label="Cancel" isDisabled={saving} onClick={() => requestDiscard("close")} />
            <Button
              label="Save proof"
              variant="primary"
              type="submit"
              icon={<Plus size={16} aria-hidden="true" />}
              isDisabled={!previewReady || Boolean(blankRecording) || saving}
              isLoading={saving}
            />
          </div>
        </form>
      </Modal>
      {discardIntent && (
        <Modal title="Discard this recording?" close={() => setDiscardIntent(null)}
          dismissOnBackdrop={false} width={450} className="proof-discard-dialog">
          <p>Your recording will be deleted. You’ll need to record it again.</p>
          <div className="modal-actions">
            <Button label="Keep recording" data-autofocus="true" onClick={() => setDiscardIntent(null)} />
            <Button label={discardIntent === "refilm" ? "Discard and record again" : "Discard recording"} variant="destructive" onClick={() => discard(discardIntent)} />
          </div>
        </Modal>
      )}
    </>
  );
}
