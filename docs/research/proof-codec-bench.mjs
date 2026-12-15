// Run from the Ante project root with an isolated copy of this script. See proof-costs.md.
// All captures are synthetic. No camera, uploads, live URLs, or user files.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as ort from "onnxruntime-web";
import { parse } from "yaml";

const digests = {
  "tiny.onnx": "9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6",
  "tiny.yml": "66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1",
  "small.onnx": "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634",
  "small.yml": "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1",
};
function readAsset(name) {
  const bytes = readFileSync(new URL(name, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== digests[name])
    throw Error("Different model file: " + name);
  return bytes;
}
ort.env.wasm.numThreads = 1;
async function loadReader(name) {
  const session = await ort.InferenceSession.create(readAsset(name + ".onnx"), {
    executionProviders: ["wasm"],
  });
  const labels = ["", ...parse(readAsset(name + ".yml").toString("utf8")).PostProcess.character_dict, " "];
  // PaddleOCR recognition input is a BGR crop, resized to height 48, normalized and padded to width 320.
  return async function recognize(b) {
    const bytes = Buffer.from(b, "base64"),
      W = bytes.length / 4 / 48,
      plane = 48 * 320;
    const x = new Float32Array(plane * 3);
    if (W > 320) throw Error("Crop too wide");
    for (let j = 0; j < 48; j++)
      for (let k = 0; k < W; k++)
        for (let c = 0; c < 3; c++) x[plane * c + j * 320 + k] = bytes[(j * W + k) * 4 + 2 - c] / 127.5 - 1;
    const out = (await session.run({ x: new ort.Tensor("float32", x, [1, 3, 48, 320]) }))[
      session.outputNames[0]
    ];
    const [n, time, chars] = out.dims;
    if (chars !== labels.length) throw Error("vocab");
    // Collapse repeated CTC labels and ignore blank labels.
    let str = "",
      last = 0;
    for (let i = 0; i < time; i++) {
      let best = 0;
      for (let c = 1; c < chars; c++) if (out.data[i * chars + c] > out.data[i * chars + best]) best = c;
      if (best && best !== last) str += labels[best];
      last = best;
    }
    return str;
  };
}
const readers = { tiny: await loadReader("tiny"), small: await loadReader("small") };
const chrome = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-background-networking"],
});
const rows = [];
try {
  const p = await chrome.newPage();
  const bundle = readFileSync("node_modules/mediabunny/dist/bundles/mediabunny.min.mjs");
  await p.route("**/*", (route) => {
    const href = route.request().url();
    if (href === "http://localhost/metrics")
      return route.fulfill({ contentType: "text/html", body: "<html></html>" });
    if (href === "http://localhost/mediabunny.mjs")
      return route.fulfill({ contentType: "text/javascript", body: bundle });
    return route.abort();
  });
  await p.goto("http://localhost/metrics");
  if (!(await p.evaluate(() => typeof VideoEncoder !== "undefined"))) throw Error("WebCodecs unavailable");
  for (const scene of ["screen", "motion"]) {
    for (const [codec, rate] of [
      ["avc", 4],
      ["avc", 3],
      ["avc", 2],
      ["avc", 1],
    ]) {
      const result = await p.evaluate(
        async ({ scene, codec, rate }) => {
          const {
            BufferTarget,
            CanvasSource,
            Mp4OutputFormat,
            Output,
            WebMOutputFormat,
            Input,
            ALL_FORMATS,
            BufferSource,
            CanvasSink,
            getFirstEncodableVideoCodec,
          } = await import("/mediabunny.mjs");
          const canvas = document.createElement("canvas");
          const W = (canvas.width = 1920),
            H = (canvas.height = 1080),
            F = 30,
            screen = scene === "screen",
            N = screen ? 113 : 450;
          const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
          const bitrate = rate * 1e6;
          if (!(await getFirstEncodableVideoCodec([codec], { width: W, height: H, frameRate: F, bitrate })))
            return { unsupported: true };
          const bg = document.createElement("canvas");
          bg.width = W + 100;
          bg.height = H + 100;
          const g = bg.getContext("2d");
          let seed = 5467;
          function rnd() {
            seed = (1664525 * seed + 1013904223) >>> 0;
            return seed / 4294967296;
          }
          g.fillStyle = "#23272b";
          g.fillRect(0, 0, W + 100, H + 100);
          if (!screen) {
            let im = g.createImageData(W + 100, H + 100);
            for (let j = 0; j < im.data.length; j += 4) {
              const light = 95 + Math.floor(40 * rnd());
              im.data[j] = light + 35;
              im.data[j + 1] = light;
              im.data[j + 2] = light - 25;
              im.data[j + 3] = 255;
            }
            g.putImageData(im, 0, 0);
            g.fillStyle = "#eeeae3";
            g.fillRect(320, 90, 1420, 970);
            for (let i = 0; i < 34; i++) {
              g.fillStyle = "#b6bfca";
              g.fillRect(360, 160 + 26 * i, 1320, 1);
              g.fillStyle = "#3a4147";
              g.font = "17px Menlo";
              g.fillText(
                i + 1 + "    sum = dp[i - 1] + values[i]       candidate = max(sum, current)",
                400,
                150 + 26 * i,
              );
            }
          }
          const labels = ["Accepted", "Wrong Answer", "Not Accepted", "Runtime Error"];
          // Vary font size, label and background. Coordinates are known, so this isolates recognition from detection.
          const render = (i) => {
            const t = i / N;
            if (screen) {
              context.drawImage(bg, 0, 0);
              for (let line = 0; line < 44; line++) {
                let n = line + Math.floor(i / 15) * 3;
                context.fillStyle = ["#a4bfda", "#efa76b", "#e8e8e8", "#9acba3"][n % 4];
                context.font = "15px Menlo";
                const statement =
                  n +
                  "    " +
                  [
                    "for (let k = 0; k < entries.length; k++) {",
                    "  const current = entries[k] + 9;",
                    "  if (current > best) best = current;",
                    "}  // strongest result so far",
                  ][n % 4];
                context.fillText(statement, 45, 65 + 21 * line);
                context.fillText(
                  "item " +
                    (n + 10) +
                    "   " +
                    String((n * 32831) % 9910).padStart(6, "0") +
                    "    " +
                    (n % 3 ? "true" : "false"),
                  1250,
                  65 + 21 * line,
                );
              }
              context.fillStyle = "#e0eeff";
              context.fillRect(1250 + ((i * 8) % 330), 989, 3, 19);
            } else {
              context.drawImage(
                bg,
                -50 + Math.round(26 * Math.sin(i * 0.12)),
                -50 + Math.round(18 * Math.cos(i * 0.18)),
              );
              for (let q = 0; q < 8; q++) {
                context.fillStyle = ["#586e98", "#364767", "#293853", "#415479"][q % 4];
                context.fillRect(
                  490 + 120 * q + 110 * Math.sin(i * 0.31),
                  660 + Math.cos(i * 0.23 + q * 0.65) * 105,
                  105,
                  190,
                );
              }
            }
            context.font = "16px Menlo";
            context.fillStyle = "#102021";
            context.fillRect(440, 450, 1000, 65);
            context.fillStyle = "#e9fcea";
            context.fillText(
              "function solve(x) { return x * " +
                ((i % 91) + 1) +
                "; }   " +
                (t > 0.92 ? "Accepted: 27/27" : "Testing: " + (i % 25) + "/27"),
              465,
              487,
            );
            const segment = Math.min(15, Math.floor((i * 16) / N)),
              size = segment % 8 >= 4 ? 16 : 12,
              light = segment >= 8;
            const word = labels[segment % 4];
            context.fillStyle = light ? "#f5f5f5" : "#212830";
            context.fillRect(520, 540, 260, 60);
            context.font = "500 " + size + "px Arial";
            context.fillStyle = light ? "#10776c" : "#60daab";
            context.fillText(word, 536, 574);
            return {
              word,
              size,
              light,
              x: 533,
              y: 574 - size,
              w: Math.ceil(context.measureText(word).width + 6),
              h: Math.ceil(size * 1.45),
            };
          };
          // Mirror the primary WebCodecs path without using the live recorder or waiting for capture.
          const target = new BufferTarget();
          const output = new Output({
            format: codec === "avc" ? new Mp4OutputFormat() : new WebMOutputFormat(),
            target,
          });
          const input = new CanvasSource(canvas, {
            codec,
            bitrate,
            latencyMode: "quality",
            contentHint: screen ? "text" : "detail",
          });
          output.addVideoTrack(input, { frameRate: F });
          await output.start();
          for (let i = 0; i < N; i++) {
            render(i);
            await input.add(i / F, 1 / F);
          }
          await output.finalize();
          const data = target.buffer;
          const file = new Input({ source: new BufferSource(data), formats: ALL_FORMATS });
          const track = await file.getPrimaryVideoTrack();
          const sink = new CanvasSink(track, { poolSize: 2 });
          let maxdiff = 0;
          const tests = [];
          for (let s = 0; s < 16; s++) {
            const idx = Math.floor((N * (s + 0.6)) / 16);
            const decoded = await sink.getCanvas((idx + 0.25) / F);
            if (!decoded) throw Error("no frame");
            maxdiff = Math.max(maxdiff, Math.abs(decoded.timestamp - idx / F));
            const { word, size, light, x, y, w, h } = render(idx);
            const processed = document.createElement("canvas");
            processed.height = 48;
            processed.width = Math.ceil((w * 48) / h);
            const ctx = processed.getContext("2d", { willReadFrequently: true });
            function pixels(source) {
              ctx.drawImage(source, x, y, w, h, 0, 0, processed.width, 48);
              const d = ctx.getImageData(0, 0, processed.width, 48).data;
              return btoa(String.fromCharCode(...d));
            }
            tests.push({ word, size, light, idx, raw: pixels(canvas), enc: pixels(decoded.canvas) });
          }
          file.dispose();
          return { tests, bytes: data.byteLength, frames: N, maxdiff: +maxdiff.toFixed(6) };
        },
        { scene, codec, rate },
      );

      if (result.unsupported) throw Error("H.264 encoding unavailable");
      if (result.maxdiff >= 1 / 60 || result.tests.length !== 16)
        throw Error("Unexpected decoded timestamps");
      const row = { scene, codec, rate, bytes: result.bytes, frames: result.frames };
      for (const [name, recognize] of Object.entries(readers)) {
        const errors = [],
          rawErrors = [];
        const normalized = (s) => s.toLowerCase().replaceAll(" ", "").trim();
        for (const t of result.tests) {
          const raw = await recognize(t.raw);
          const processed = await recognize(t.enc);
          const sample = { word: t.word, size: t.size, light: t.light };
          if (normalized(raw) !== normalized(t.word)) rawErrors.push({ ...sample, raw });
          if (normalized(processed) !== normalized(t.word)) errors.push({ ...sample, processed });
        }
        row[name] = { original: 16 - rawErrors.length, encoded: 16 - errors.length, rawErrors, errors };
      }
      rows.push(row);
      console.error(scene, rate, result.bytes, row.tiny.encoded, row.small.encoded);
    }
  }
  console.log(JSON.stringify({ chrome: chrome.version(), rows }, null, 2));
} finally {
  await chrome.close();
}
