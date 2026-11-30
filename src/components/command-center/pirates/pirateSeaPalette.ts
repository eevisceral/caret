/**
 * RGB fills sampled from `public/third-party/kenney-monochrome-pirates/02-tilemap-packed-kenney-monochrome-pirates-272x128.png`
 * (center 12×12 region of each tile, opaque pixels only), aligned to the user-locked terrain mapping:
 * seafloor = GIDs 18/19/20 and sandfloor = GIDs 1/2/3/22.
 */
export const PIRATE_SEA_FLOOR_RGB: readonly [number, number, number] = [142, 139, 183];
export const PIRATE_SEA_FLOOR_B_RGB: readonly [number, number, number] = [143, 140, 184];
/** Lighter crest / foam read based on seafloor variant GID20. */
export const PIRATE_SEA_FOAM_HIGHLIGHT_RGB: readonly [number, number, number] = [144, 140, 184];
/** Deeper still-water channel (derived from fish-shadow / dark water decor family). */
export const PIRATE_SEA_CHANNEL_RGB: readonly [number, number, number] = [116, 113, 150];
/** Darkest “wall / rock / ink” tone (avg tile GID 58 — outline family). */
export const PIRATE_SHADE_DARK_RGB: readonly [number, number, number] = [68, 65, 93];
/** Island interior sand floor (avg GID1 from mapped sandfull set). */
export const PIRATE_GRASS_LAND_RGB: readonly [number, number, number] = [181, 176, 221];
/** Cardinal shore (avg from GIDs 5/21/23/39 in mapped shoreline set). */
export const PIRATE_SHORE_CARD_RGB: readonly [number, number, number] = [161, 157, 201];
/** Outer-corner shore (avg from GIDs 4/6/38/40). */
export const PIRATE_SHORE_NE_RGB: readonly [number, number, number] = [149, 145, 188];

export function rgbCss(rgb: readonly [number, number, number]): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

/** Canvas / vignette overlays (screen-space tints in {@link import("./PirateSeaLayer")}). */
export function rgbaCss(rgb: readonly [number, number, number], alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}
