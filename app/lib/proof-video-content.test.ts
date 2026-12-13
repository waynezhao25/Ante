import assert from "node:assert/strict";
import { test } from "node:test";
import {
  frameHasVisibleDetail, proofVideoIsBlank, PROOF_FRAME_HEIGHT, PROOF_FRAME_WIDTH, sampleFrameIndices,
} from "./proof-video-content";

const pixels = PROOF_FRAME_WIDTH * PROOF_FRAME_HEIGHT;

function paint(
  frame: Uint8Array | Uint8ClampedArray, left: number, top: number, width: number, height: number, value: number,
) {
  const channels = frame.length / pixels;
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++) {
      const offset = (y * PROOF_FRAME_WIDTH + x) * channels;
      frame.fill(value, offset, offset + 3);
    }
  }
}

test("draws one random frame from each segment of the entire clip", () => {
  const start = sampleFrameIndices(120, () => 0);
  const end = sampleFrameIndices(120, () => 0.999);
  assert.deepEqual(start, Array.from({ length: 12 }, (_, i) => i * 10));
  assert.deepEqual(end, start.map((index) => index + 9));
  assert.deepEqual(sampleFrameIndices(4, () => 0.7), [0, 1, 2, 3]);
  assert.deepEqual(sampleFrameIndices(0), []);
});

test("detects featureless scenes while preserving detailed dark screens", () => {
  for (const frame of [new Uint8Array(pixels * 3), new Uint8ClampedArray(pixels * 4)]) {
    assert.equal(frameHasVisibleDetail(frame), false);
    paint(frame, 15, 15, 3, 3, 255);
    assert.equal(frameHasVisibleDetail(frame), false);
    frame.fill(16);
    for (const y of [13, 19, 25, 31]) {
      paint(frame, 12, y, 26, 1, 60);
      paint(frame, 44, y, 11, 1, 105);
    }
    assert.equal(frameHasVisibleDetail(frame), true);
    frame.fill(255);
    assert.equal(frameHasVisibleDetail(frame), false);
  }
});

test("treats almost entirely featureless samples as blank", () => {
  assert.equal(proofVideoIsBlank(Array(12).fill(false)), true);
  assert.equal(proofVideoIsBlank([...Array(11).fill(false), true]), true);
  assert.equal(proofVideoIsBlank([...Array(10).fill(false), true, true]), false);
  assert.equal(proofVideoIsBlank([false, true]), false);
  assert.equal(proofVideoIsBlank([]), false);
});
