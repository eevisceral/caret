/**
 * Kenney Monochrome Pirates packed tilemap: 16×16 tiles, 1px pack gap, 17×8 grid, 136 tiles.
 * @see public/third-party/kenney-monochrome-pirates/01-tilesheet-meta-kenney-monochrome-pirates-16px-1px-gap.txt
 */
export const TILED_GID_MASK = 0x1fffffff;

/**
 * Land grid step and canvas blit **destination** size. Sheet cells are {@link PIRATE_PACK_STRIDE_PX};
 * using 20px here yields ~36% fewer tiles than 16px for the same island — less `drawImage` work.
 */
export const PIRATE_TILE_PX = 20;
/**
 * Cap backing-store resolution for pirate map canvases (sea + islands). `2` matches Retina DPR but
 * doubles GPU fill rate; `1` keeps art crisp enough at map zoom while cutting buffer size sharply.
 */
export const PIRATE_MAP_CANVAS_MAX_DPR = 1;
/** Packed PNG is a tight 17×8 grid of 16px cells (17×16 = 272, 8×16 = 128). The separate “+1px” gap in Kenney’s tilesheet meta file is for the loose tile export, not this sheet. */
export const PIRATE_PACK_STRIDE_PX = 16;
export const PIRATE_SHEET_COLS = 17;
export const PIRATE_SHEET_ROWS = 8;
export const PIRATE_TILE_COUNT = 136;
export const PIRATE_SHEET_PX_W = 272;
export const PIRATE_SHEET_PX_H = 128;

const viteBase =
  typeof import.meta !== "undefined" && import.meta.env?.BASE_URL != null
    ? String(import.meta.env.BASE_URL)
    : "/";
const baseWithSlash = viteBase.match(/\/$/) ? viteBase : `${viteBase}/`;

/** Packed sheet URL (Vite / Tauri–safe: respects import.meta.env.BASE_URL). */
export const PIRATE_TILEMAP_PACKED_URL = `${baseWithSlash}third-party/kenney-monochrome-pirates/02-tilemap-packed-kenney-monochrome-pirates-272x128.png`.replace(
  /([^:]\/)\/+/g,
  "$1"
);

let pirateTilemapImagePromise: Promise<HTMLImageElement> | null = null;

/**
 * One shared load for the Kenney packed sheet. Multiple `WorkspaceIslandLayer` nodes reuse it so
 * remounts and zoom LOD switches do not each flash an empty `Image` decode cycle.
 */
export function loadPirateTilemapPackedImage(): Promise<HTMLImageElement> {
  if (pirateTilemapImagePromise) {
    return pirateTilemapImagePromise;
  }
  pirateTilemapImagePromise = new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.addEventListener("load", () => {
      resolve(img);
    });
    img.addEventListener("error", () => {
      pirateTilemapImagePromise = null;
      reject(new Error("Failed to load pirate tilemap image"));
    });
    img.src = PIRATE_TILEMAP_PACKED_URL;
  });
  return pirateTilemapImagePromise;
}

/** Strip Tiled horizontal/vertical/diagonal flip flags; local tile id 1..n. */
export function stripTiledGid(gid: number): number {
  if (!Number.isFinite(gid) || gid === 0) {
    return 0;
  }
  return (gid as number) & TILED_GID_MASK;
}

/**
 * Tiled GID (firstgid=1) → 0-based index in packed sheet, or -1 if empty/invalid.
 */
export function gidToSheetIndex1Based(gid: number): number {
  if (gid === 0) {
    return -1;
  }
  const id = stripTiledGid(gid);
  if (id < 1 || id > PIRATE_TILE_COUNT) {
    return -1;
  }
  return id - 1;
}

export type SourceRect = { sx: number; sy: number; w: number; h: number };

/**
 * 0-based tile index (0..135) in row-major order (17 columns).
 */
export function indexToSourceRect(sheetIndex0: number): SourceRect {
  if (sheetIndex0 < 0 || sheetIndex0 >= PIRATE_TILE_COUNT) {
    throw new RangeError(`sheetIndex0 out of range: ${sheetIndex0}`);
  }
  const col = sheetIndex0 % PIRATE_SHEET_COLS;
  const row = Math.floor(sheetIndex0 / PIRATE_SHEET_COLS);
  return {
    sx: col * PIRATE_PACK_STRIDE_PX,
    sy: row * PIRATE_PACK_STRIDE_PX,
    w: PIRATE_PACK_STRIDE_PX,
    h: PIRATE_PACK_STRIDE_PX,
  };
}

export function gidToSourceRect(gid1Based: number): SourceRect | null {
  const idx = gidToSheetIndex1Based(gid1Based);
  if (idx < 0) {
    return null;
  }
  return indexToSourceRect(idx);
}
