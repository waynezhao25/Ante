import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { detectProofContentType, proofMediaResponse, readProofCapture, readProofFields, validUploadSize } from "./proof-media";
import { PROOF_PHOTO_MAX_BYTES } from "./proofs";

function submission(hex: string, mode = "timelapse", type = "video/webm") {
  const form = new FormData();
  form.set("submissionId", randomUUID());
  form.set("captureMode", mode);
  form.append("media", new File([Buffer.from(hex, "hex")], "capture", { type }));
  return form;
}

test("recognizes capture signatures and rejects unexpected, duplicate, and oversized media", async () => {
  const webm = "1a45dfa3874282847765626d";
  const mp4 = "000000146674797069736f6d000000006d703431";
  const jpeg = "ffd8ff";
  for (const [hex, mode, expected] of [
    [webm, "timelapse", "video/webm"], [mp4, "screen", "video/mp4"], [jpeg, "photo", "image/jpeg"],
  ]) {
    const capture = await readProofCapture(submission(hex, mode, expected));
    assert.equal(typeof capture === "string" ? capture : capture.contentType, expected);
  }
  assert.equal(typeof await readProofCapture(submission("1a45dfa38b4282886d6174726f736b61")), "string");
  assert.equal(typeof await readProofCapture(submission("000000146674797061766966000000006d696631")), "string");
  const extra = submission(webm);
  extra.append("image", extra.get("media")!);
  assert.equal(typeof await readProofCapture(extra), "string");
  const other = submission(webm);
  other.append("media", other.get("media")!);
  assert.equal(typeof await readProofCapture(other), "string");
  other.delete("media");
  assert.equal(typeof await readProofCapture(other), "string");
  other.set("captureMode", "photo");
  other.set("media", new File([Buffer.from(jpeg, "hex"), Buffer.alloc(PROOF_PHOTO_MAX_BYTES)], "oversized.jpg"));
  assert.equal(typeof await readProofCapture(other), "string");
});

test("new proof requires one in-app capture mode matching the media bytes", async () => {
  const jpeg = "ffd8ff";
  const missing = submission(jpeg, "photo", "image/jpeg");
  missing.delete("captureMode");
  const duplicate = submission(jpeg, "photo", "image/jpeg");
  duplicate.append("captureMode", "photo");
  for (const form of [
    missing, duplicate,
    submission(jpeg, "gallery", "image/jpeg"),
    submission(jpeg, "screen"),
    submission(jpeg, "timelapse"),
    submission("1a45dfa3874282847765626d", "photo", "image/jpeg"),
    submission("89504e470d0a1a0a", "photo", "image/jpeg"),
    submission("52494646000000005745425056503820", "photo", "image/jpeg"),
  ]) assert.equal(typeof await readProofCapture(form), "string");
});

test("answers video byte ranges with the requested bytes and private response headers", async () => {
  const bytes = Buffer.from("0123456789");
  for (const [requestRange, expectedRange, text] of [
    ["bytes=2-4", "bytes 2-4/10", "234"],
    ["bytes=8-", "bytes 8-9/10", "89"],
    ["bytes=-2", "bytes 8-9/10", "89"],
  ]) {
    const result = proofMediaResponse(bytes, "video/webm", requestRange);
    assert.equal(result.status, 206);
    assert.equal(result.headers.get("content-range"), expectedRange);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.equal(result.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await result.text(), text);
  }
  for (const range of ["bytes=20-", "bytes=-0", "bytes=0-1,3-4"]) {
    const result = proofMediaResponse(bytes, "video/webm", range);
    assert.equal(result.status, 416);
    assert.equal(result.headers.get("content-range"), "bytes */10");
  }
  const result = proofMediaResponse(bytes, "image/png", "bytes=2-4");
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "0123456789");
});

test("recognizes stored formats and checks the exact upload size limits", () => {
  for (const [type, signature, limit] of [
    ["image/jpeg", "ffd8ff", 5_242_880],
    ["image/png", "89504e470d0a1a0a", 5_242_880],
    ["image/webp", "52494646000000005745425056503820", 5_242_880],
    ["video/webm", "1a45dfa3874282847765626d", 12_582_912],
    ["video/mp4", "000000146674797069736f6d000000006d703431", 12_582_912],
  ] as const) {
    assert.equal(detectProofContentType(Buffer.from(signature, "hex"), limit), type);
    assert.equal(validUploadSize(type, limit), true);
    assert.equal(validUploadSize(type, limit + 1), false);
    assert.equal(validUploadSize(type, 0), false);
  }
  assert.equal(validUploadSize("image/gif", 1024), false);
  assert.equal(validUploadSize("video/mp4", 1.5), false);
});

test("validates the submission ID and note limits before storing a check-in", () => {
  const submissionId = randomUUID();
  const title = "a".repeat(120);
  const explanation = "b".repeat(5000);
  assert.deepEqual(readProofFields(submissionId, title, explanation), { submissionId, title, explanation });
  assert.equal(typeof readProofFields("bad-id", "", ""), "string");
  assert.equal(typeof readProofFields(submissionId, title + "a", ""), "string");
  assert.equal(typeof readProofFields(submissionId, "", explanation + "b"), "string");
  assert.equal(typeof readProofFields(submissionId, "", "a\0b"), "string");
});
