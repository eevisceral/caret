import type { SourceRect } from "./tileSheet";
import { PIRATE_TILE_PX, gidToSourceRect, indexToSourceRect } from "./tileSheet";

/**
 * Blit a GID (1-based) or raw sheet index (0-based) from the packed image at dest (px).
 */
export function drawGid1Based(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  gid1Based: number,
  destX: number,
  destY: number,
): void {
  const r = gidToSourceRect(gid1Based);
  if (!r) {
    return;
  }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, r.sx, r.sy, r.w, r.h, destX, destY, PIRATE_TILE_PX, PIRATE_TILE_PX);
}

export function drawSheetIndex0(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  sheetIndex0: number,
  destX: number,
  destY: number,
): void {
  const r: SourceRect = indexToSourceRect(sheetIndex0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, r.sx, r.sy, r.w, r.h, destX, destY, PIRATE_TILE_PX, PIRATE_TILE_PX);
}
