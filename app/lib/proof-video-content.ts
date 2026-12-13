export const PROOF_FRAME_WIDTH = 96;
export const PROOF_FRAME_HEIGHT = 54;
export const BLANK_PROOF_VIDEO_ERROR = "This recording is mostly blank. Record again with your work visible.";

const MAX_SAMPLES = 12;
const TILE_WIDTH = 12;
const TILE_HEIGHT = 9;
const DETAIL_CONTRAST = 18;

export function sampleFrameIndices(totalFrames: number, random = Math.random) {
  const samples = Math.min(totalFrames, MAX_SAMPLES);
  return Array.from({ length: samples }, (_, index) => {
    const first = Math.floor(index * totalFrames / samples);
    const end = Math.floor((index + 1) * totalFrames / samples);
    return first + Math.floor(random() * (end - first));
  });
}

export function frameHasVisibleDetail(pixels: Uint8Array | Uint8ClampedArray) {
  const channels = pixels.length / (PROOF_FRAME_WIDTH * PROOF_FRAME_HEIGHT);
  if (channels !== 3 && channels !== 4) throw new Error("Unexpected proof frame dimensions.");

  function hasContrast(first: number, second: number) {
    return Math.abs(pixels[first] - pixels[second]) >= DETAIL_CONTRAST ||
      Math.abs(pixels[first + 1] - pixels[second + 1]) >= DETAIL_CONTRAST ||
      Math.abs(pixels[first + 2] - pixels[second + 2]) >= DETAIL_CONTRAST;
  }

  let detailTiles = 0;
  for (let top = 0; top < PROOF_FRAME_HEIGHT; top += TILE_HEIGHT) {
    for (let left = 0; left < PROOF_FRAME_WIDTH; left += TILE_WIDTH) {
      let edges = 0;
      for (let y = top; y < top + TILE_HEIGHT && edges < 3; y++) {
        for (let x = left; x < left + TILE_WIDTH && edges < 3; x++) {
          const pixel = (y * PROOF_FRAME_WIDTH + x) * channels;
          if ((x > left && hasContrast(pixel, pixel - channels)) ||
              (y > top && hasContrast(pixel, pixel - PROOF_FRAME_WIDTH * channels))) edges++;
        }
      }
      // A solid background or tiny indicator should not count as visible work.
      if (edges >= 3 && ++detailTiles >= 2) return true;
    }
  }
  return false;
}

export function proofVideoIsBlank(detail: readonly boolean[]) {
  return detail.length > 0 && detail.filter(Boolean).length <= Math.floor(detail.length / 10);
}
