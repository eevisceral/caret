/**
 * One row per cell in Kenney Monochrome Pirates packed sheet (Tiled firstgid=1 … 136).
 * Kenney does not ship per-tile names; summaries tie to this app’s `kenneyPiratesTileCatalog` and sample `.tmx` usage.
 */
import {
  ISLAND_ANCHOR_GID,
  ISLAND_FLAG_GID,
  ISLAND_FLAG_LARGE_BOTTOM_GID,
  ISLAND_FLAG_LARGE_TOP_GID,
  ISLAND_FLAG_SMALL_GID,
  ISLAND_PROP_EXCLUDED_GIDS,
  ISLAND_ROUGH_SAND_PATCH_GID,
  ISLAND_ROWBOAT_LEFT_GID,
  ISLAND_ROWBOAT_RIGHT_GID,
  ISLAND_SMALL_DECOR_GIDS,
  ISLAND_X_MARK_GID,
  KENNEY_TERRAIN_SEMANTICS_BY_GID,
  PIRATE_SHIP_BLOCKED_GIDS,
  MAP_AGENT_SKULL_GID,
  PIRATE_UNIT_MAP_GID,
  PIRATE_UNIT_MAP_GID_ALT,
  PIRATE_UNIT_MAP_GID_REVIEW,
  SEA_SCATTER_GIDS,
  TREASURE_CHEST_CLOSED_GID,
  TREASURE_CHEST_HALF_OPEN_GID,
  TREASURE_CHEST_OPEN_GID,
  WATER_FLOATING_BOTTLE_GID,
  WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
  WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
  WATER_BOULDER_GROUP_TOP_LEFT_GID,
  WATER_BOULDER_GROUP_TOP_RIGHT_GID,
} from "./kenneyPiratesTileCatalog";
import { PIRATE_SHEET_COLS, PIRATE_TILE_COUNT } from "./tileSheet";

export type KenneyMonochromePiratesTileRow = {
  /** Tiled local id (firstgid=1). */
  gid: number;
  /** 0-based index in row-major packed sheet. */
  sheetIndex0: number;
  row: number;
  col: number;
  /** Stable id: semantic when curated in-repo, otherwise grid coordinates only. */
  id: string;
  /** Human-readable; unknown cells stay honest (no invented art labels). */
  summary: string;
  /** Short honest label for curated / role-based tiles only; omitted for unknown generic cells. */
  artLabel?: string;
};

const SEA_SCATTER_SET = new Set(SEA_SCATTER_GIDS);
const ISLAND_DECOR_SET = new Set(ISLAND_SMALL_DECOR_GIDS);

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function entryForGid(gid: number): KenneyMonochromePiratesTileRow {
  const sheetIndex0 = gid - 1;
  const row = Math.floor(sheetIndex0 / PIRATE_SHEET_COLS);
  const col = sheetIndex0 % PIRATE_SHEET_COLS;
  const gridId = `gid-${pad3(gid)}-r${row}-c${col}`;
  const terrainSemantic = KENNEY_TERRAIN_SEMANTICS_BY_GID[gid];

  if (terrainSemantic) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: terrainSemantic.semanticId,
      summary: terrainSemantic.summary,
      artLabel: terrainSemantic.artLabel,
    };
  }
  if (gid === PIRATE_UNIT_MAP_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "ui-pirate-unit-map",
      summary: "Curated: primary map figure — female pirate (sheet GID 126, `PIRATE_UNIT_MAP_GID`).",
      artLabel: "Pirate (female, map default)",
    };
  }
  if (gid === PIRATE_UNIT_MAP_GID_REVIEW) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "ui-pirate-unit-map-review",
      summary: "Curated: review map figure — male pirate (sheet GID 127, `PIRATE_UNIT_MAP_GID_REVIEW`).",
      artLabel: "Pirate (male, map review)",
    };
  }
  if (gid === 125) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "ui-character-mermaid",
      summary: "Curated: mermaid character frame (do not use as map agent sprite).",
      artLabel: "Mermaid (sheet)",
    };
  }
  if (gid === PIRATE_UNIT_MAP_GID_ALT) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "ui-pirate-character-male-alt",
      summary: "Curated: alternate male pirate frame on the packed sheet (optional map character).",
      artLabel: "Pirate (male alternate)",
    };
  }
  if (gid === 93) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "terrain-footsteps",
      summary: "Curated: footsteps tile (GID 93), optional character trail marker.",
      artLabel: "Footsteps",
    };
  }
  if (gid === MAP_AGENT_SKULL_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "ui-map-agent-skull",
      summary:
        "Curated: map agent idle skull (`MAP_AGENT_SKULL_GID`) — persisted pin, quiet 1h–2h inactivity; not island decor.",
      artLabel: "Map agent (idle skull)",
    };
  }
  if (gid === TREASURE_CHEST_OPEN_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-treasure-chest-open",
      summary:
        "Curated: treasure chest fully open (`TREASURE_CHEST_OPEN_GID`), used beside map agents when the thread is busy (streaming and/or in-flight tools).",
      artLabel: "Treasure chest (open)",
    };
  }
  if (gid === TREASURE_CHEST_HALF_OPEN_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-treasure-chest-half-open",
      summary:
        "Curated: treasure chest halfway open (`TREASURE_CHEST_HALF_OPEN_GID`), used beside map agents for transitional statuses.",
      artLabel: "Treasure chest (half-open)",
    };
  }
  if (gid === TREASURE_CHEST_CLOSED_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-treasure-chest-closed",
      summary:
        "Curated: treasure chest fully closed (`TREASURE_CHEST_CLOSED_GID`), used beside map agents when thread is on hold/ready.",
      artLabel: "Treasure chest (closed)",
    };
  }
  if (gid === WATER_FLOATING_BOTTLE_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-water-floating-bottle",
      summary:
        "Curated: floating bottle water decor (`WATER_FLOATING_BOTTLE_GID`), limited to at most one placement per workspace island.",
      artLabel: "Floating bottle",
    };
  }
  if (gid === WATER_BOULDER_GROUP_TOP_LEFT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-water-boulder-group-top-left",
      summary:
        "Curated: 2x2 water boulder group top-left tile (`WATER_BOULDER_GROUP_TOP_LEFT_GID`), paired with 53/69/70 as one decor object.",
      artLabel: "Water boulder (group top-left)",
    };
  }
  if (gid === WATER_BOULDER_GROUP_TOP_RIGHT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-water-boulder-group-top-right",
      summary:
        "Curated: 2x2 water boulder group top-right tile (`WATER_BOULDER_GROUP_TOP_RIGHT_GID`), paired with 52/69/70 as one decor object.",
      artLabel: "Water boulder (group top-right)",
    };
  }
  if (gid === WATER_BOULDER_GROUP_BOTTOM_LEFT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-water-boulder-group-bottom-left",
      summary:
        "Curated: 2x2 water boulder group bottom-left tile (`WATER_BOULDER_GROUP_BOTTOM_LEFT_GID`), paired with 52/53/70 as one decor object.",
      artLabel: "Water boulder (group bottom-left)",
    };
  }
  if (gid === WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-water-boulder-group-bottom-right",
      summary:
        "Curated: 2x2 water boulder group bottom-right tile (`WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID`), paired with 52/53/69 as one decor object.",
      artLabel: "Water boulder (group bottom-right)",
    };
  }
  if (gid === ISLAND_FLAG_GID || gid === ISLAND_FLAG_LARGE_TOP_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-flag-large-top",
      summary: "Curated: island large flag top (`ISLAND_FLAG_LARGE_TOP_GID`), must be stacked over its bottom tile.",
      artLabel: "Island flag (top)",
    };
  }
  if (gid === ISLAND_FLAG_LARGE_BOTTOM_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-flag-large-bottom",
      summary: "Curated: island large flag bottom (`ISLAND_FLAG_LARGE_BOTTOM_GID`), must be stacked below its top tile.",
      artLabel: "Island flag (bottom)",
    };
  }
  if (gid === ISLAND_FLAG_SMALL_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-flag-small",
      summary:
        "Curated: small 1×1 beach flag (`ISLAND_FLAG_SMALL_GID`); placed beside the docked rowboat, not for random scatter.",
      artLabel: "Island flag (small)",
    };
  }
  if (gid === ISLAND_X_MARK_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-x-mark",
      summary: "Curated: island X mark (`ISLAND_X_MARK_GID`).",
      artLabel: "X mark",
    };
  }
  if (gid === ISLAND_ROUGH_SAND_PATCH_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-rough-sand-patch",
      summary: "Curated: island rough sand patch (`ISLAND_ROUGH_SAND_PATCH_GID`).",
      artLabel: "Rough sand patch",
    };
  }
  if (gid === ISLAND_ANCHOR_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-anchor",
      summary: "Curated: island anchor decor (`ISLAND_ANCHOR_GID`).",
      artLabel: "Anchor",
    };
  }
  if (gid === ISLAND_ROWBOAT_LEFT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-rowboat-left",
      summary:
        "Curated: rowboat stern / left half (`ISLAND_ROWBOAT_LEFT_GID`), horizontal with bow east; pair with `ISLAND_ROWBOAT_RIGHT_GID` on the tile to the east.",
      artLabel: "Rowboat (stern)",
    };
  }
  if (gid === ISLAND_ROWBOAT_RIGHT_GID) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: "prop-island-rowboat-right",
      summary:
        "Curated: rowboat bow / right half (`ISLAND_ROWBOAT_RIGHT_GID`), horizontal with bow east; pair with `ISLAND_ROWBOAT_LEFT_GID` on the tile to the west.",
      artLabel: "Rowboat (bow)",
    };
  }
  if (PIRATE_SHIP_BLOCKED_GIDS.has(gid)) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: gridId,
      summary: "Curated: part of the sample galleon in `12-sample-map-overworld.tmx` — excluded from autoscatter (`PIRATE_SHIP_BLOCKED_GIDS`).",
      artLabel: "Galleon (sample map)",
    };
  }
  if (ISLAND_PROP_EXCLUDED_GIDS.has(gid)) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: gridId,
      summary: "Curated: excluded from 1×1 island props — hull shard, half-flag, or rigging strip (`ISLAND_PROP_EXCLUDED_GIDS`).",
      artLabel: "Prop fragment (excluded)",
    };
  }
  if (SEA_SCATTER_SET.has(gid)) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: gridId,
      summary: "Curated: empty-sea scatter candidate — ripples / flotsam (`SEA_SCATTER_GIDS`).",
      artLabel: "Sea surface detail",
    };
  }
  if (ISLAND_DECOR_SET.has(gid)) {
    return {
      gid,
      sheetIndex0,
      row,
      col,
      id: gridId,
      summary: "Curated: island small-decor pool (`ISLAND_SMALL_DECOR_GIDS`).",
      artLabel: "Island prop",
    };
  }

  return {
    gid,
    sheetIndex0,
    row,
    col,
    id: gridId,
    summary: `Packed sheet cell row ${row} column ${col}; no in-repo semantic label (see Kenney art or add one after visual pass).`,
  };
}

function buildManifest(): readonly KenneyMonochromePiratesTileRow[] {
  const rows: KenneyMonochromePiratesTileRow[] = [];
  for (let gid = 1; gid <= PIRATE_TILE_COUNT; gid += 1) {
    rows.push(entryForGid(gid));
  }
  return rows;
}

/** All 136 tiles, GID order (same as Tiled local ids with firstgid=1). */
export const KENNEY_MONOCHROME_PIRATES_TILES: readonly KenneyMonochromePiratesTileRow[] = buildManifest();

const byGidArray: (KenneyMonochromePiratesTileRow | undefined)[] = [];
for (const row of KENNEY_MONOCHROME_PIRATES_TILES) {
  byGidArray[row.gid] = row;
}

/** O(1) lookup by Tiled GID (1…136). */
export function kenneyMonochromePiratesTileByGid(gid: number): KenneyMonochromePiratesTileRow | undefined {
  if (!Number.isFinite(gid) || gid < 1 || gid > PIRATE_TILE_COUNT) {
    return undefined;
  }
  return byGidArray[gid];
}
