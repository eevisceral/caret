/**
 * Slices the Kenney Monochrome Pirates packed tilemap (272×128) into 16×16 tiles.
 * Row-major 17×8 grid — matches PIRATE_SHEET_COLS/PIRATE_TILE_COUNT in src/.../tileSheet.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, "..");

// Mirrors src/components/command-center/pirates/tileSheet.ts
const PIRATE_TILE_PX = 16;
const PIRATE_SHEET_COLS = 17;
const PIRATE_SHEET_ROWS = 8;
const PIRATE_TILE_COUNT = 136;
const PIRATE_SHEET_PX_W = 272;
const PIRATE_SHEET_PX_H = 128;

const PACKED_PNG = path.join(
  REPO_ROOT,
  "public/third-party/kenney-monochrome-pirates/02-tilemap-packed-kenney-monochrome-pirates-272x128.png"
);
const OUT_DIR = path.join(
  REPO_ROOT,
  "public/third-party/kenney-monochrome-pirates/tiles-by-gid"
);

const pad3 = (n) => String(n).padStart(3, "0");

function main() {
  if (PIRATE_SHEET_COLS * PIRATE_SHEET_ROWS !== PIRATE_TILE_COUNT) {
    throw new Error(
      `Internal: expected ${PIRATE_SHEET_COLS}×${PIRATE_SHEET_ROWS} = ${PIRATE_TILE_COUNT} tiles`
    );
  }

  const raw = fs.readFileSync(PACKED_PNG);
  const sheet = PNG.sync.read(raw);

  if (sheet.width !== PIRATE_SHEET_PX_W || sheet.height !== PIRATE_SHEET_PX_H) {
    throw new Error(
      `Expected packed PNG ${PIRATE_SHEET_PX_W}×${PIRATE_SHEET_PX_H}, got ${sheet.width}×${sheet.height}: ${PACKED_PNG}`
    );
  }

  if (
    sheet.width !== PIRATE_SHEET_COLS * PIRATE_TILE_PX ||
    sheet.height !== PIRATE_SHEET_ROWS * PIRATE_TILE_PX
  ) {
    throw new Error(
      `Tile grid mismatch: ${sheet.width}×${sheet.height} is not ${PIRATE_SHEET_COLS}×${PIRATE_TILE_PX} by ${PIRATE_SHEET_ROWS}×${PIRATE_TILE_PX}`
    );
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const srcW = sheet.width;
  const { data: src } = sheet;
  let n = 0;

  for (let r = 0; r < PIRATE_SHEET_ROWS; r++) {
    for (let c = 0; c < PIRATE_SHEET_COLS; c++) {
      const srcX0 = c * PIRATE_TILE_PX;
      const srcY0 = r * PIRATE_TILE_PX;
      /** Tiled local id (firstgid=1), same as `kenneyPiratesTileManifest` / `gidToSheetIndex1Based`. */
      const tiledGid = n + 1;
      n++;

      const out = new PNG({ width: PIRATE_TILE_PX, height: PIRATE_TILE_PX });
      for (let y = 0; y < PIRATE_TILE_PX; y++) {
        const srcRow = (srcY0 + y) * srcW * 4 + srcX0 * 4;
        const dstRow = y * PIRATE_TILE_PX * 4;
        src.copy(
          out.data,
          dstRow,
          srcRow,
          srcRow + PIRATE_TILE_PX * 4
        );
      }

      const name = `gid-${pad3(tiledGid)}-r${r}-c${c}.png`;
      const outPath = path.join(OUT_DIR, name);
      fs.writeFileSync(outPath, PNG.sync.write(out));
    }
  }

  if (n !== PIRATE_TILE_COUNT) {
    throw new Error(`Expected to emit ${PIRATE_TILE_COUNT} tiles, wrote ${n}`);
  }

  console.log(
    `Wrote ${n} files to ${path.relative(REPO_ROOT, OUT_DIR) || "tiles-by-gid"}`
  );
}

main();
