/*!
 * Streak flame, a Canvas 2D adaptation of React Bits ASCII Text by David Haz.
 * https://github.com/DavidHDev/react-bits/blob/main/src/content/TextAnimations/ASCIIText/ASCIIText.jsx
 * The flame geometry, light and motion are specific to Ante.
 *
 * MIT + Commons Clause License Condition v1.0
 *
 * Copyright (c) 2026 David Haz
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * ## Commons Clause Restriction
 *
 * You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**
 *
 * The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**
 *
 * What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**
 *
 * ## No Warranty
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

const SIZE = 512;
const CHARS = " .,:~/+*71xoO8%#@@";
const SPARK_CHARS = [1, 2, 4, 5, 6, 7, 10];
const FONT = '"SFMono-Regular", Consolas, "Liberation Mono", monospace';
const GLYPH_WIDTH = 36,
  GLYPH_HEIGHT = 42,
  TONES = 22;
const PAPER = [251, 247, 243],
  EMBER = [241, 80, 37],
  INK = [10, 10, 10];
const FRAME_INTERVAL = 1000 / 30 - 1;
const DRIFT_SPEED = 0.23;
const GLYPH_SPEED = 1.2;
// In the 512-unit field the tip can lean by about one and a half glyphs.
const TIP_LEAN = 13;
const TIP_LIFT = 5;
const ASSEMBLE_MS = 1100;
const DISSOLVE_MS = 360;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function mix(a: number[], b: number[], amount: number) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * amount));
}

function tone(n: number) {
  const rgb =
    n < 0.53
      ? mix(PAPER, EMBER, 0.18 + (n / 0.53) * 0.82)
      : mix(EMBER, INK, ((n - 0.53) / 0.47) * 0.69);
  return "rgb(" + rgb.join(",") + ")";
}

function createCanvas(width: number, height: number) {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  return el;
}

// Rasterize each letter at each shade once. The hot path copies only image tiles.
function buildAtlas() {
  const atlas = createCanvas(CHARS.length * GLYPH_WIDTH, GLYPH_HEIGHT * TONES);
  const g = atlas.getContext("2d");
  if (!g) return null;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let j = 0; j < TONES; j++) {
    g.fillStyle = tone(j / (TONES - 1));
    g.font = (j > 6 ? "700" : "500") + " " + GLYPH_HEIGHT * 0.99 + "px " + FONT;
    Array.from(CHARS).forEach((char, i) => {
      g.fillText(char, (i + 0.5) * GLYPH_WIDTH, (j + 0.54) * GLYPH_HEIGHT);
    });
  }
  return atlas;
}

// Each frame moves the sampling points through these pre-shaded ribbons.
// The field's red channel stores intensity and its alpha defines the silhouette.
function buildField() {
  const base = createCanvas(SIZE, SIZE);
  const g = base.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const paint = (
    d: string,
    points: [number, number, number, number],
    stops: [number, number][],
  ) => {
    const gradient = g.createLinearGradient(...points);
    stops.forEach(([n, k]) => gradient.addColorStop(n, "rgb(" + [k, k, k].join(",") + ")"));
    g.fillStyle = gradient;
    g.fill(new Path2D(d));
  };
  const outer =
    "M216 27 C298 60 365 141 319 241 C365 221 382 161 370 130 C418 184 458 270 423 361 C385 459 291 498 192 463 C108 433 63 357 85 271 C99 219 139 192 147 140 C177 175 178 221 165 248 C207 223 261 138 216 27Z";
  paint(
    outer,
    [106, 120, 419, 374],
    [
      [0, 63],
      [0.29, 147],
      [0.58, 202],
      [0.76, 100],
      [1, 224],
    ],
  );
  paint(
    "M216 27 C293 55 365 139 319 241 C302 279 250 307 228 340 C213 364 195 393 223 439 C165 406 147 334 204 266 C278 178 275 125 216 27Z",
    [204, 92, 322, 156],
    [
      [0, 69],
      [0.45, 177],
      [1, 230],
    ],
  );
  paint(
    "M147 140 C178 179 176 224 165 248 C216 209 247 129 216 27 C255 82 278 185 191 274 C123 350 175 433 223 444 C124 428 87 355 118 277 C138 228 157 212 147 140Z",
    [100, 182, 247, 365],
    [
      [0, 191],
      [0.55, 100],
      [1, 206],
    ],
  );
  paint(
    "M370 130 C424 194 447 264 411 334 C379 388 313 414 312 459 C395 433 443 363 437 286 C429 232 409 180 370 130Z",
    [322, 441, 442, 270],
    [
      [0, 252],
      [0.72, 159],
      [1, 97],
    ],
  );
  paint(
    "M111 373 C151 443 233 477 312 412 C341 389 357 333 343 299 C385 335 394 389 342 436 C273 493 145 474 111 373Z",
    [204, 474, 360, 313],
    [
      [0, 247],
      [0.52, 200],
      [1, 139],
    ],
  );
  // A transparent pocket of air makes the streak readable at small sizes.
  const core =
    "M233 443 C193 424 167 380 184 336 C197 303 220 291 231 265 C237 290 230 311 222 327 C264 312 301 253 276 189 C327 232 353 312 319 360 C338 356 352 335 358 322 C365 385 306 457 233 443Z";
  g.globalCompositeOperation = "destination-out";
  g.fillStyle = "#000";
  g.fill(new Path2D(core));
  g.globalCompositeOperation = "source-over";
  paint(
    "M207 302 C226 279 239 272 232 247 C256 274 237 309 222 327 C229 302 234 287 231 265 L219 289Z",
    [221, 263, 238, 318],
    [
      [0, 170],
      [1, 33],
    ],
  );
  paint(
    "M246 435 C214 409 226 381 249 353 C273 323 280 303 273 283 C323 337 303 399 246 435Z",
    [231, 433, 282, 310],
    [
      [0, 108],
      [0.68, 48],
      [1, 158],
    ],
  );

  return g.getImageData(0, 0, SIZE, SIZE).data;
}

// Stable pseudo-random samples keep the texture from flickering between frames.
function hash(x: number, y: number) {
  let n = (Math.imul(x, 198491317) + Math.imul(y, 6542989)) | 0;
  n = Math.imul(n ^ (n >>> 15), 2246822507);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
}

export function createFlameRenderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return null;
  const atlas = buildAtlas(),
    field = buildField();
  if (!atlas || !field) return null;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sparks = Array.from({ length: 28 }, (_, n) => ({
    x: 91 + hash(13, n) * 330,
    phase: hash(n, 4),
    speed: 0.105 + 0.115 * hash(57, n),
    shade: hash(59, n),
    size: hash(n, 15),
  }));

  let frameId = 0,
    visible = false,
    dirty = true,
    time = 0.15,
    then = 0,
    dpr = 1;
  const events = new AbortController();
  const { signal } = events;
  let aimX = 0,
    aimY = 0;
  let lean = 0,
    lift = 0,
    breeze = 0;
  const arrival = performance.now();
  let formation = 0;
  let exit: { start: number; from: number; timer: number } | undefined;

  function followPointer(event: PointerEvent) {
    if (event.pointerType !== "mouse" || motion.matches || !visible || exit) return;
    // Use viewport coordinates so the text side responds as smoothly as the artwork.
    aimX = (event.clientX / window.innerWidth) * 2 - 1;
    aimY = (event.clientY / window.innerHeight) * 2 - 1;
    breeze = clamp(breeze + event.movementX / 330 + event.movementY / 670, -0.32, 0.32);
  }

  function releasePointer() {
    aimX = aimY = breeze = 0;
  }

  const glyph = (
    symbol: number,
    shade: number,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => {
    ctx.drawImage(
      atlas,
      symbol * GLYPH_WIDTH,
      shade * GLYPH_HEIGHT,
      GLYPH_WIDTH,
      GLYPH_HEIGHT,
      x - width / 2,
      y - height / 2,
      width,
      height,
    );
  };

  const render = (dt: number) => {
    time += dt * DRIFT_SPEED;
    const ease = 1 - Math.exp(-dt / 0.2);
    breeze *= Math.exp(-dt / 0.16);
    lean += (aimX + breeze - lean) * ease;
    lift += (aimY - lift) * ease;
    const t = time;
    const glyphTime = t * GLYPH_SPEED;
    const size = Math.max(1, canvas.width);
    ctx.setTransform(size / SIZE, 0, 0, size / SIZE, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";

    const step = clamp((7.1 * SIZE * dpr) / size, 7.4, 10.5),
      rowHeight = step * 1.16;
    const cols = Math.ceil(SIZE / step),
      rows = Math.ceil(SIZE / rowHeight);
    for (let row = 0; row < rows; row++) {
      const y = (row + 0.5) * rowHeight;
      const heat = 1 - y / SIZE,
        tipWeight = heat * heat;
      const bend =
        (Math.sin(y * 0.027 + t * 2.73) * 10 +
          5 * Math.cos(y * 0.055 + t * 2.48) +
          Math.sin(t * 1.93) * 4) *
          tipWeight *
          0.26 +
        lean * TIP_LEAN * tipWeight;
      const flow = y * 0.034 + t * 2.84;
      const glyphFlow = y * 0.034 + glyphTime * 2.84;
      for (let col = 0; col < cols; col++) {
        const x = (col + 0.5) * step;
        // Bend the sampled silhouette while each printed character stays on its grid.
        let sampleX = x - bend;
        let sampleY = y - lift * TIP_LIFT * tipWeight;
        const noise = hash(row, col);
        const wave = Math.sin(flow + x * 0.023),
          swirl = Math.cos(y * 0.019 + x * 0.045 + t * 1.04);
        sampleX += (wave + swirl * 0.5) * (tipWeight * 1.7 + 0.34);
        sampleY += Math.sin(x * 0.028 + t * 1.82) * (0.75 + heat * 1.5);
        const pixel = (Math.round(sampleY) * SIZE + Math.round(sampleX)) << 2;
        if (
          sampleX < 1 ||
          sampleX > SIZE - 2 ||
          sampleY < 1 ||
          sampleY > SIZE - 2 ||
          field[pixel + 3] < 50
        )
          continue;
        const intensity = field[pixel] / 255;
        const density = clamp(
          intensity * 0.94 +
            0.07 +
            0.043 * Math.sin(glyphFlow + x * 0.023) +
            0.032 * Math.cos(y * 0.019 + x * 0.045 + glyphTime * 1.04) +
            0.075 * (noise - 0.5),
          0,
          1,
        );
        const blend = hash(row + 7, col);
        const symbol = Math.floor(
          3 + (CHARS.length - 4) * clamp(density * 0.95 + 0.43 * (blend - 0.43), 0, 1),
        );
        const shade = Math.round((TONES - 1) * clamp(density * 0.78 + 0.035, 0, 1));
        if (formation === 1) {
          glyph(symbol, shade, x, y, step * 1.4, rowHeight * 1.3);
          continue;
        }

        // A staggered wave builds from the base. Reverse it to release the tip
        // first, letting each mark taper to a spark along the same curved path.
        const delay = heat * 0.29 + noise * 0.23;
        const progress = clamp((formation - delay) / 0.48, 0, 1);
        if (!progress) continue;
        const loose = 1 - progress;
        const drift = loose * loose;
        const curl = Math.sin(loose * Math.PI) * (noise - 0.5) * 18;
        const scatter = (x - SIZE / 2) * 0.3 + (blend - 0.5) * 150;
        const spark = SPARK_CHARS[Math.floor(blend * SPARK_CHARS.length)];
        ctx.globalAlpha = progress * progress * (3 - 2 * progress);
        glyph(
          progress < 0.32 + noise * 0.28 ? spark : symbol,
          shade,
          x + scatter * drift + curl,
          y - (36 + 85 * hash(col, row + 13)) * drift,
          step * 1.4,
          rowHeight * 1.3,
        );
      }
    }
    // Draw the loose embers last, fading at both ends of their path.
    sparks.forEach((spark, index) => {
      const life = (spark.phase + t * spark.speed) % 1,
        swirl = Math.sin(life * 6.25 + index);
      const x = spark.x + 7 * swirl;
      const y = 304 - life * 277 - Math.cos(index * 1.87) * 45;
      if (y < 12 || y > 448 || Math.abs(x - 250) < 70 + y * 0.23) return;
      ctx.globalAlpha = formation * Math.min(0.6, life * 3, (1 - life) * 3);
      const sparkSize = spark.size > 0.87 ? 12 : 8;
      glyph(
        SPARK_CHARS[index % SPARK_CHARS.length],
        Math.floor(5 + spark.shade * 11),
        x,
        y,
        sparkSize,
        sparkSize * 1.16,
      );
    });
    ctx.globalAlpha = 1;

    if (!canvas.hasAttribute("data-ready")) canvas.dataset.ready = "";
  };

  function frame(now: number) {
    frameId = 0;
    if (signal.aborted || !visible || document.hidden) return;
    if (dirty) {
      const width = canvas.getBoundingClientRect().width || 355;
      // Supersample tiny glyphs on low-density displays and cap the backing store on phones.
      dpr = clamp(window.devicePixelRatio || 1, 1.5, 2);
      const side = Math.min(1280, Math.round(width * dpr));
      if (side !== canvas.width) canvas.width = canvas.height = side;
      dirty = false;
      then = 0;
    }
    if (!then || now - then >= FRAME_INTERVAL || motion.matches || formation < 1 || exit) {
      const dt = then && !motion.matches ? Math.min(0.06, (now - then) / 1000) : 0;
      if (motion.matches) formation = 1;
      else if (exit) formation = exit.from * clamp(1 - (now - exit.start) / DISSOLVE_MS, 0, 1);
      else formation = clamp((now - arrival) / ASSEMBLE_MS, 0, 1);
      render(dt);
      then = motion.matches ? 0 : now;
    }
    if (!motion.matches && !(exit && formation === 0)) frameId = requestAnimationFrame(frame);
  }

  // A reduced-motion visitor gets one still frame on mount and resize.
  function syncPlayback() {
    if (motion.matches || !visible || document.hidden) {
      releasePointer();
      lean = lift = 0;
    }
    if (signal.aborted || !visible || document.hidden) {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      then = 0;
    } else if (!frameId) {
      frameId = requestAnimationFrame(frame);
    }
  }

  function resize() {
    dirty = true;
    syncPlayback();
  }
  const intersection = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    syncPlayback();
  });
  const sizeObserver = new ResizeObserver(resize);
  intersection.observe(canvas);
  sizeObserver.observe(canvas);
  window.addEventListener("pointermove", followPointer, { signal, passive: true });
  document.documentElement.addEventListener("pointerleave", releasePointer, { signal });
  window.addEventListener("pointercancel", releasePointer, { signal });
  window.addEventListener("blur", releasePointer, { signal });
  window.addEventListener("resize", resize, { signal });
  document.addEventListener("visibilitychange", syncPlayback, { signal });
  motion.addEventListener("change", syncPlayback, { signal });

  return {
    disperse(navigate: () => void) {
      if (exit) return true;
      if (motion.matches || !visible || document.hidden || !formation) return false;
      // Use a wall-clock deadline so throttled animation frames never block a link.
      exit = {
        start: performance.now(),
        from: formation,
        timer: window.setTimeout(navigate, DISSOLVE_MS),
      };
      return true;
    },
    destroy() {
      if (exit) clearTimeout(exit.timer);
      events.abort();
      syncPlayback();
      intersection.disconnect();
      sizeObserver.disconnect();
      delete canvas.dataset.ready;
    },
  };
}
