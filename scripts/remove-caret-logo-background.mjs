/**
 * Remove flat white (and off-white) background from the Caret logo PNG, punch
 * inner "hole" whites, and export a 1024×1024 square with transparent margin.
 * Requires: npx (uses pngjs from devDependencies)
 */
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

const ROOT = path.resolve(import.meta.dirname, "..");
/**
 * `node scripts/remove-caret-logo-background.mjs` → app icon (default).
 * `node scripts/remove-caret-logo-background.mjs <in.png> [out.png]` for other assets.
 */
const argv = process.argv.slice(2);
const IN_PATH = path.resolve(ROOT, argv[0] ?? "public/caret_app_icon.png");
const OUT_PATH = path.resolve(ROOT, argv[1] ?? argv[0] ?? "public/caret_app_icon.png");
const OUT_SIZE = 1024;
/** Pixels on edges must be above this to walk outward background (BFS). */
const WALK_LUM = 200.5;
/** Trapped whites inside counters (not reachable) become transparent. */
const INNER_WHITE = 250;

function lum(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * 4-way flood: mark "outer background" = reachable from any border through
 * pixels with luminance > walkLum. Logo body stays ≤~200 so the fill stops.
 */
/**
 * If almost every border pixel is already transparent, the image is keyed; do
 * not re-run the white flood (it would not seed and would destroy alpha).
 */
function isAlreadyTransparentEdges(png) {
  const w = png.width;
  const h = png.height;
  const d = png.data;
  const edge = 2 * w + 2 * h - 4;
  let clear = 0;
  for (let x = 0; x < w; x++) {
    for (const y of [0, h - 1]) {
      if (d[4 * (y * w + x) + 3] < 5) {
        clear++;
      }
    }
  }
  for (let y = 1; y < h - 1; y++) {
    for (const x of [0, w - 1]) {
      if (d[4 * (y * w + x) + 3] < 5) {
        clear++;
      }
    }
  }
  return clear / edge > 0.85;
}

function floodOuter(w, h, getRgb, walkLum) {
  const n = w * h;
  const outer = new Uint8Array(n);
  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const id = (x, y) => y * w + x;
  const push = (x, y) => {
    const L = lum(...getRgb(x, y));
    if (L <= walkLum) return;
    const i = id(x, y);
    if (outer[i]) return;
    outer[i] = 1;
    qx[tail] = x;
    qy[tail] = y;
    tail++;
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  const dx = [1, -1, 0, 0];
  const dy = [0, 0, 1, -1];
  while (head < tail) {
    const x = qx[head];
    const y = qy[head];
    head++;
    for (let d = 0; d < 4; d++) {
      const nx = x + dx[d];
      const ny = y + dy[d];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      push(nx, ny);
    }
  }
  return outer;
}

function applyAlphaInPlace(data, w, h) {
  const getRgb = (x, y) => {
    const o = 4 * (y * w + x);
    return [data[o], data[o + 1], data[o + 2]];
  };
  const outer = floodOuter(w, h, getRgb, WALK_LUM);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = 4 * i;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const L = lum(r, g, b);
      const isOuter = outer[i];
      const isInnerHole = !isOuter && L > INNER_WHITE;
      if (isOuter || isInnerHole) {
        data[o + 3] = 0;
      } else {
        data[o + 3] = 255;
      }
    }
  }

  dematteWhiteFringeInPlace(data, w, h);
}

/** Un-premultiply light anti-alias that still blended with a white background. */
function dematteWhiteFringeInPlace(data, w, h) {
  const id = (x, y) => y * w + x;
  const touchesEmpty = (x, y) => {
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
        return true;
      }
      if (data[4 * id(nx, ny) + 3] < 1) {
        return true;
      }
    }
    return false;
  };

  const DARK_CAP = 120;
  const LIGHT_FLOOR = 200;
  const MAX_CHROMA = 45;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = 4 * id(x, y);
      if (data[o + 3] < 1) {
        continue;
      }
      if (!touchesEmpty(x, y)) {
        continue;
      }
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx < DARK_CAP) {
        continue;
      }
      if (mx < LIGHT_FLOOR) {
        continue;
      }
      if (mx - mn > MAX_CHROMA) {
        continue;
      }

      const invA = 1.0 - mx / 255.0;
      if (invA < 0.012) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      if (invA < 0.04) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }

      let nr = (r - 255.0 * (1.0 - invA)) / invA;
      let ng = (g - 255.0 * (1.0 - invA)) / invA;
      let nb = (b - 255.0 * (1.0 - invA)) / invA;
      const aByte = Math.max(0, Math.min(255, Math.round(invA * 255.0)));
      if (aByte < 2) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      data[o] = Math.max(0, Math.min(255, Math.round(nr)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(ng)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(nb)));
      data[o + 3] = aByte;
    }
  }
}

function contentBounds(w, h, data) {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[4 * (y * w + x) + 3];
      if (a < 1) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX) return null;
  return { minX, minY, maxX, maxY };
}

function blitToSquare(src, w, h, outSize) {
  const b = contentBounds(w, h, src.data);
  if (!b) {
    throw new Error("No opaque pixels in image");
  }
  const tw = b.maxX - b.minX + 1;
  const th = b.maxY - b.minY + 1;
  const dst = new PNG({ width: outSize, height: outSize, colorType: 6 });
  dst.data.fill(0);
  const ox0 = (outSize - tw) >> 1;
  const oy0 = (outSize - th) >> 1;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const sx = b.minX + x;
      const sy = b.minY + y;
      const si = 4 * (sy * w + sx);
      const di = 4 * ((oy0 + y) * outSize + (ox0 + x));
      dst.data[di] = src.data[si];
      dst.data[di + 1] = src.data[si + 1];
      dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = src.data[si + 3];
    }
  }
  return dst;
}

if (!fs.existsSync(IN_PATH)) {
  console.error("Input not found:", IN_PATH);
  process.exit(1);
}

const buf = fs.readFileSync(IN_PATH);
const src = PNG.sync.read(buf);
if (src.width !== src.height) {
  console.warn("Expected square source; got", src.width, "x", src.height);
}

const work = new PNG({ width: src.width, height: src.height, colorType: 6 });
work.data = Buffer.from(src.data);
if (work.data.length < src.width * src.height * 4) {
  throw new Error("Invalid PNG buffer");
}

if (isAlreadyTransparentEdges(work)) {
  console.log("Source looks pre-matted (transparent border); only de-matting + square layout.");
  dematteWhiteFringeInPlace(work.data, work.width, work.height);
} else {
  applyAlphaInPlace(work.data, work.width, work.height);
}

const out = blitToSquare(work, work.width, work.height, OUT_SIZE);
const outBuf = PNG.sync.write(out);
fs.writeFileSync(OUT_PATH, outBuf);
const rel = path.relative(ROOT, OUT_PATH) || "out";
console.log("Wrote", OUT_PATH, `(${OUT_SIZE}×${OUT_SIZE})`);
console.log("Re-run: bunx tauri icon", rel);
