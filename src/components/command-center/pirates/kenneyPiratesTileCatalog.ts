/**
 * Tiled GID usage for Kenney Monochrome Pirates (`02-tilemap-packed-…272x128.png`, firstgid=1).
 * `blockedShip` = tiles used by the big ship in `Tiled/12-sample-map-overworld.tmx` Objects A (hull, masts, sails, deck).
 * Procedural spawns must not use these; manual props on islands can use unblocked decor GIDs.
 */
/** Canonical open-water tile (user-locked mapping). */
export const TERRAIN_WATER_GID = 18;
/** Alternate open-water tile (user-locked mapping). */
export const TERRAIN_WATER_B_GID = 19;
/** Third open-water tile (user-locked mapping). */
export const TERRAIN_WATER_C_GID = 20;
/**
 * Legacy name kept for compatibility with existing code paths.
 * In the current island spec this points to primary sand floor, not water.
 */
export const TERRAIN_GRASS_GID = 1;
/** Sand floor full variants for island interior. */
export const TERRAIN_SAND_FLOOR_GIDS: readonly number[] = [1, 2, 3, 22];
/**
 * Sand shoreline edges keyed by where water is adjacent.
 */
export const TERRAIN_SHORE_W_GID = 21;
export const TERRAIN_SHORE_E_GID = 23;
export const TERRAIN_SHORE_N_GID = 5;
export const TERRAIN_SHORE_S_GID = 39;
/** Outer convex corners keyed by water sides. */
export const TERRAIN_SHORE_NW_GID = 4;
export const TERRAIN_SHORE_NE_GID = 6;
export const TERRAIN_SHORE_SW_GID = 38;
export const TERRAIN_SHORE_SE_GID = 40;
/**
 * Concave **sand pool** corners (Kenney sheet): mostly sand with a diagonal water wedge toward an enclosed pool.
 * In a 2×2 layout with NW={@link TERRAIN_SAND_POOL_CORNER_NW_GID}, NE={@link TERRAIN_SAND_POOL_CORNER_NE_GID},
 * SW={@link TERRAIN_SAND_POOL_CORNER_SW_GID}, SE={@link TERRAIN_SAND_POOL_CORNER_SE_GID}, the wedges meet so the
 * center reads as a water pocket ringed by sand — use for interior 2×2 water and diagonal‑only water adjacency.
 */
export const TERRAIN_SAND_POOL_CORNER_NW_GID = 56;
export const TERRAIN_SAND_POOL_CORNER_NE_GID = 57;
export const TERRAIN_SAND_POOL_CORNER_SW_GID = 73;
export const TERRAIN_SAND_POOL_CORNER_SE_GID = 74;

/**
 * Human-meaningful terrain semantic ids for app code that should not depend on raw GIDs.
 * Keep names orientation-specific and stable so map logic can key by semantic intent.
 */
export const KENNEY_TERRAIN_SEMANTIC_TO_GID = {
  "seafloor-full": TERRAIN_WATER_GID,
  "seafloor-full-alt": TERRAIN_WATER_B_GID,
  "seafloor-full-alt-2": TERRAIN_WATER_C_GID,
  /**
   * Sand floor full variants (no shoreline).
   */
  "sandfloor-full-a": 1,
  "sandfloor-full-b": 2,
  "sandfloor-full-c": 3,
  "sandfloor-full-d": 22,
  "sandfloor-left-shore": TERRAIN_SHORE_W_GID,
  "sandfloor-right-shore": TERRAIN_SHORE_E_GID,
  "sandfloor-top-shore": TERRAIN_SHORE_N_GID,
  "sandfloor-bottom-shore": TERRAIN_SHORE_S_GID,
  "sandfloor-top-left-convex-shore": TERRAIN_SHORE_NW_GID,
  "sandfloor-top-right-convex-shore": TERRAIN_SHORE_NE_GID,
  "sandfloor-bottom-left-convex-shore": TERRAIN_SHORE_SW_GID,
  "sandfloor-bottom-right-convex-shore": TERRAIN_SHORE_SE_GID,
  "sandfloor-pool-corner-nw": TERRAIN_SAND_POOL_CORNER_NW_GID,
  "sandfloor-pool-corner-ne": TERRAIN_SAND_POOL_CORNER_NE_GID,
  "sandfloor-pool-corner-sw": TERRAIN_SAND_POOL_CORNER_SW_GID,
  "sandfloor-pool-corner-se": TERRAIN_SAND_POOL_CORNER_SE_GID,
} as const;

export type KenneyTerrainSemanticId = keyof typeof KENNEY_TERRAIN_SEMANTIC_TO_GID;

export type KenneyTerrainSemanticTile = {
  semanticId: KenneyTerrainSemanticId;
  gid: number;
  summary: string;
  artLabel: string;
};

/**
 * Terrain semantic metadata used by manifest labeling and tests.
 * Summary/artLabel must stay aligned with semantic id meaning.
 */
export const KENNEY_TERRAIN_SEMANTIC_TILES: Readonly<Record<KenneyTerrainSemanticId, KenneyTerrainSemanticTile>> =
  Object.freeze({
    "seafloor-full": {
      semanticId: "seafloor-full",
      gid: TERRAIN_WATER_GID,
      summary: "Curated terrain semantic `seafloor-full` (`TERRAIN_WATER_GID`), primary open sea floor.",
      artLabel: "Sea floor (full)",
    },
    "seafloor-full-alt": {
      semanticId: "seafloor-full-alt",
      gid: TERRAIN_WATER_B_GID,
      summary: "Curated terrain semantic `seafloor-full-alt` (`TERRAIN_WATER_B_GID`), alternate open sea floor.",
      artLabel: "Sea floor (full, alternate)",
    },
    "seafloor-full-alt-2": {
      semanticId: "seafloor-full-alt-2",
      gid: TERRAIN_WATER_C_GID,
      summary: "Curated terrain semantic `seafloor-full-alt-2` (`TERRAIN_WATER_C_GID`), third open sea floor variant.",
      artLabel: "Sea floor (full, alternate 2)",
    },
    "sandfloor-full-a": {
      semanticId: "sandfloor-full-a",
      gid: 1,
      summary: "Curated terrain semantic `sandfloor-full-a` (GID 1), full island sand floor variant A.",
      artLabel: "Sand floor (full A)",
    },
    "sandfloor-full-b": {
      semanticId: "sandfloor-full-b",
      gid: 2,
      summary: "Curated terrain semantic `sandfloor-full-b` (GID 2), full island sand floor variant B.",
      artLabel: "Sand floor (full B)",
    },
    "sandfloor-full-c": {
      semanticId: "sandfloor-full-c",
      gid: 3,
      summary: "Curated terrain semantic `sandfloor-full-c` (GID 3), full island sand floor variant C.",
      artLabel: "Sand floor (full C)",
    },
    "sandfloor-full-d": {
      semanticId: "sandfloor-full-d",
      gid: 22,
      summary: "Curated terrain semantic `sandfloor-full-d` (GID 22), full island sand floor variant D.",
      artLabel: "Sand floor (full D)",
    },
    "sandfloor-left-shore": {
      semanticId: "sandfloor-left-shore",
      gid: TERRAIN_SHORE_W_GID,
      summary: "Curated terrain semantic `sandfloor-left-shore` (`TERRAIN_SHORE_W_GID`): shoreline on left edge.",
      artLabel: "Sand floor (left shore)",
    },
    "sandfloor-right-shore": {
      semanticId: "sandfloor-right-shore",
      gid: TERRAIN_SHORE_E_GID,
      summary: "Curated terrain semantic `sandfloor-right-shore` (`TERRAIN_SHORE_E_GID`): shoreline on right edge.",
      artLabel: "Sand floor (right shore)",
    },
    "sandfloor-top-shore": {
      semanticId: "sandfloor-top-shore",
      gid: TERRAIN_SHORE_N_GID,
      summary: "Curated terrain semantic `sandfloor-top-shore` (`TERRAIN_SHORE_N_GID`): shoreline on top edge.",
      artLabel: "Sand floor (top shore)",
    },
    "sandfloor-bottom-shore": {
      semanticId: "sandfloor-bottom-shore",
      gid: TERRAIN_SHORE_S_GID,
      summary: "Curated terrain semantic `sandfloor-bottom-shore` (`TERRAIN_SHORE_S_GID`): shoreline on bottom edge.",
      artLabel: "Sand floor (bottom shore)",
    },
    "sandfloor-top-left-convex-shore": {
      semanticId: "sandfloor-top-left-convex-shore",
      gid: TERRAIN_SHORE_NW_GID,
      summary:
        "Curated terrain semantic `sandfloor-top-left-convex-shore` (`TERRAIN_SHORE_NW_GID`): convex top-left shoreline corner.",
      artLabel: "Sand floor (top-left convex shore)",
    },
    "sandfloor-top-right-convex-shore": {
      semanticId: "sandfloor-top-right-convex-shore",
      gid: TERRAIN_SHORE_NE_GID,
      summary:
        "Curated terrain semantic `sandfloor-top-right-convex-shore` (`TERRAIN_SHORE_NE_GID`): convex top-right shoreline corner.",
      artLabel: "Sand floor (top-right convex shore)",
    },
    "sandfloor-bottom-left-convex-shore": {
      semanticId: "sandfloor-bottom-left-convex-shore",
      gid: TERRAIN_SHORE_SW_GID,
      summary:
        "Curated terrain semantic `sandfloor-bottom-left-convex-shore` (`TERRAIN_SHORE_SW_GID`): convex bottom-left shoreline corner.",
      artLabel: "Sand floor (bottom-left convex shore)",
    },
    "sandfloor-bottom-right-convex-shore": {
      semanticId: "sandfloor-bottom-right-convex-shore",
      gid: TERRAIN_SHORE_SE_GID,
      summary:
        "Curated terrain semantic `sandfloor-bottom-right-convex-shore` (`TERRAIN_SHORE_SE_GID`): convex bottom-right shoreline corner.",
      artLabel: "Sand floor (bottom-right convex shore)",
    },
    "sandfloor-pool-corner-nw": {
      semanticId: "sandfloor-pool-corner-nw",
      gid: TERRAIN_SAND_POOL_CORNER_NW_GID,
      summary:
        "Curated terrain semantic `sandfloor-pool-corner-nw` (`TERRAIN_SAND_POOL_CORNER_NW_GID`): NW ring cell around a 2×2 sand‑framed pool — sand TL of the 2×2 block, wedge toward SE.",
      artLabel: "Sand pool corner (NW of pool)",
    },
    "sandfloor-pool-corner-ne": {
      semanticId: "sandfloor-pool-corner-ne",
      gid: TERRAIN_SAND_POOL_CORNER_NE_GID,
      summary:
        "Curated terrain semantic `sandfloor-pool-corner-ne` (`TERRAIN_SAND_POOL_CORNER_NE_GID`): NE ring cell — sand TR of the 2×2 block, wedge toward SW.",
      artLabel: "Sand pool corner (NE of pool)",
    },
    "sandfloor-pool-corner-sw": {
      semanticId: "sandfloor-pool-corner-sw",
      gid: TERRAIN_SAND_POOL_CORNER_SW_GID,
      summary:
        "Curated terrain semantic `sandfloor-pool-corner-sw` (`TERRAIN_SAND_POOL_CORNER_SW_GID`): SW ring cell — sand BL of the 2×2 block, wedge toward NE.",
      artLabel: "Sand pool corner (SW of pool)",
    },
    "sandfloor-pool-corner-se": {
      semanticId: "sandfloor-pool-corner-se",
      gid: TERRAIN_SAND_POOL_CORNER_SE_GID,
      summary:
        "Curated terrain semantic `sandfloor-pool-corner-se` (`TERRAIN_SAND_POOL_CORNER_SE_GID`): SE ring cell — sand BR of the 2×2 block, wedge toward NW.",
      artLabel: "Sand pool corner (SE of pool)",
    },
  });

const terrainByGidBuilder: Record<number, KenneyTerrainSemanticTile> = {};
for (const tile of Object.values(KENNEY_TERRAIN_SEMANTIC_TILES)) {
  terrainByGidBuilder[tile.gid] = tile;
}

export const KENNEY_TERRAIN_SEMANTICS_BY_GID: Readonly<Record<number, KenneyTerrainSemanticTile>> =
  Object.freeze(terrainByGidBuilder);

/**
 * 16×16 pirate figures: bottom row of the packed sheet — 125 mermaid (not map agents), 126 female,
 * 127 male review pose, 128 male alternate. GIDs 17 and 19 are sea/terrain tiles, not characters.
 * @see `docs/map-kenney-island-tile-spec.md`, `PirateUnitSprite`, `kenneyPiratesTileManifest`.
 */
export const PIRATE_UNIT_MAP_GID = 126;
export const PIRATE_UNIT_MAP_GID_REVIEW = 127;
export const PIRATE_UNIT_MAP_GID_ALT = 128;
/**
 * Skull tile for persisted map agents idle 1h–2h (“last chance”); not terrain or procedural decor.
 */
export const MAP_AGENT_SKULL_GID = 123;
/** Footsteps marker rendered behind map agents at spawn. */
export const PIRATE_UNIT_FOOTSTEPS_GID = 93;
/** Treasure chest states for thread status decoration beside map agents. */
export const TREASURE_CHEST_OPEN_GID = 134;
export const TREASURE_CHEST_HALF_OPEN_GID = 135;
export const TREASURE_CHEST_CLOSED_GID = 136;

/**
 * GIDs to never auto-place in sea scatter or island props (the ship in the sample map and contiguous deck).
 * Derived from Tiled `12-sample-map-overworld.tmx` Object layers, stripGid, plus contiguous hull.
 */
/**
 * Galleon + deck in `12-sample-map-overworld.tmx` — excluded from **terrain autotile** and sea scatter.
 * Fragment / half-object tiles belong in {@link ISLAND_PROP_EXCLUDED_GIDS} only so shores stay readable.
 */
export const PIRATE_SHIP_BLOCKED_GIDS: ReadonlySet<number> = new Set([
  78, 79, 80, 81, 82,
  94, 95, 96, 97, 98, 99, 100, 101, 102,
  106, 107, 109, 110, 112, 113, 115, 116,
  /** Bottom row: pirate minis 125–128 (not land autotile) + contiguous ship/deck to end of run. */
  125, 126, 127, 128, 129, 130, 131, 132, 133,
]);

/**
 * No 1×1 procedural prop placement (trees/rocks/beach picks). Superset of {@link PIRATE_SHIP_BLOCKED_GIDS}.
 * Intentionally **not** wired into land/water autotile — those tiles can stay valid as shoreline **terrain**.
 */
export const ISLAND_PROP_EXCLUDED_GIDS: ReadonlySet<number> = new Set<number>([
  ...PIRATE_SHIP_BLOCKED_GIDS,
  /** Half-flags, rigging strips, hull shards, broken multi-part flotsam. */
  15, 83, 88, 93, 104,
]);

/** Water-adjacent decor for empty sea: ripples, flotsam (GIDs that read as “water stuff”, not land props). */
export const SEA_SCATTER_GIDS: readonly number[] = [121, 35, 36, 71, 54, 37].filter((g) => !PIRATE_SHIP_BLOCKED_GIDS.has(g));
/** Curated water boulder scatter tiles (can place many, with spacing/occupancy rules). */
export const WATER_BOULDER_SCATTER_GIDS: readonly number[] = [35, 36, 54].filter((g) => !PIRATE_SHIP_BLOCKED_GIDS.has(g));
/** Floating bottle decor in water (place at most one per workspace island). */
export const WATER_FLOATING_BOTTLE_GID = 91;
/**
 * 2×2 water boulder cluster, rendered as one grouped decor object.
 * Top row: 52 (left), 53 (right). Bottom row: 69 (left), 70 (right).
 */
export const WATER_BOULDER_GROUP_TOP_LEFT_GID = 52;
export const WATER_BOULDER_GROUP_TOP_RIGHT_GID = 53;
export const WATER_BOULDER_GROUP_BOTTOM_LEFT_GID = 69;
export const WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID = 70;
export const WATER_BOULDER_GROUP_GIDS: readonly number[] = [
  WATER_BOULDER_GROUP_TOP_LEFT_GID,
  WATER_BOULDER_GROUP_TOP_RIGHT_GID,
  WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
  WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
];

/** Large island flag pair: top must always be stacked above bottom. */
export const ISLAND_FLAG_LARGE_TOP_GID = 92;
export const ISLAND_FLAG_LARGE_BOTTOM_GID = 109;
/** Small 1×1 beach flag — `ISLAND_PROP_EXCLUDED_GIDS` (no random scatter); placed beside the docked rowboat. */
export const ISLAND_FLAG_SMALL_GID = 88;
/**
 * Legacy alias retained for compatibility; runtime placement should use
 * {@link ISLAND_FLAG_LARGE_TOP_GID} + {@link ISLAND_FLAG_LARGE_BOTTOM_GID} as a mandatory pair.
 */
export const ISLAND_FLAG_GID = ISLAND_FLAG_LARGE_TOP_GID;
/**
 * Rowboat, horizontal (bow points **east**): stern / left half — place on the **west** cell of a pair
 * (prefer shoreline water next to land; beached-on-sand is a fallback). East neighbor must be
 * {@link ISLAND_ROWBOAT_RIGHT_GID}.
 */
export const ISLAND_ROWBOAT_LEFT_GID = 101;
/** Rowboat bow / right half; west neighbor must be {@link ISLAND_ROWBOAT_LEFT_GID}. */
export const ISLAND_ROWBOAT_RIGHT_GID = 102;
export const ISLAND_ROUGH_SAND_PATCH_GID = 55;
export const ISLAND_ANCHOR_GID = 87;
export const ISLAND_X_MARK_GID = 119;
export const ISLAND_SINGLETON_DECOR_GIDS: readonly number[] = [
  ISLAND_ROUGH_SAND_PATCH_GID,
  ISLAND_ANCHOR_GID,
  ISLAND_X_MARK_GID,
];
export const ISLAND_PALM_SMALL_TOP_GID = 89;
/** Small palm is a standalone 1x1 tile (no required bottom pair). */
export const ISLAND_PALM_SMALL_GID = ISLAND_PALM_SMALL_TOP_GID;
/**
 * Probability an island attempts at most one small palm placement ({@link ISLAND_PALM_SMALL_GID}).
 * Large palms and other decor are unchanged.
 */
export const ISLAND_SMALL_PALM_SPAWN_CHANCE = 0.5;
export const ISLAND_PALM_LARGE_TOP_GID = 90;
export const ISLAND_PALM_LARGE_BOTTOM_GIDS: readonly number[] = [106, 107];
/** Legacy alias retained for compatibility; use {@link ISLAND_PALM_LARGE_BOTTOM_GIDS} for runtime picks. */
export const ISLAND_PALM_LARGE_BOTTOM_GID = 107;
export const ISLAND_PALM_PAIRS: ReadonlyArray<{ top: number; bottom: number }> = [
  ...ISLAND_PALM_LARGE_BOTTOM_GIDS.map((bottom) => ({ top: ISLAND_PALM_LARGE_TOP_GID, bottom })),
];
/** GID 105 — gold pile (island interior decor). */
export const ISLAND_GOLD_PILE_GID = 105;
/** @deprecated Use {@link ISLAND_GOLD_PILE_GID}. */
export const ISLAND_BRUSH_GID = ISLAND_GOLD_PILE_GID;
/**
 * At most this many gold piles ({@link ISLAND_GOLD_PILE_GID}) per island, placed before rock scatter.
 */
export const ISLAND_GOLD_PILE_MAX_PER_ISLAND = 1;
/** Land rock scatter only ({@link pickIslandGroundDecorRockGid}); gold pile is separate. */
export const ISLAND_ROCK_GIDS: readonly number[] = [111, 110];

/**
 * Uniform pick among {@link ISLAND_ROCK_GIDS} (medium/large boulder).
 */
export function pickIslandGroundDecorRockGid(rng: () => number): number {
  const gids = ISLAND_ROCK_GIDS;
  return gids[Math.floor(rng() * gids.length)]!;
}

/**
 * Broad legacy list for manifest / tooling. Prefer themed pools for runtime scatter.
 * Excludes 55 (reserved X) and {@link ISLAND_FLAG_GID} from random props so they are not duplicated.
 */
export const ISLAND_SMALL_DECOR_GIDS: readonly number[] = [
  ...ISLAND_SINGLETON_DECOR_GIDS,
  ISLAND_FLAG_LARGE_TOP_GID,
  ISLAND_FLAG_LARGE_BOTTOM_GID,
  ISLAND_PALM_SMALL_GID,
  ISLAND_PALM_LARGE_TOP_GID,
  ...ISLAND_PALM_LARGE_BOTTOM_GIDS,
  ...ISLAND_ROCK_GIDS,
  ISLAND_GOLD_PILE_GID,
].filter((g) => !PIRATE_SHIP_BLOCKED_GIDS.has(g));

function allowProp(g: number): boolean {
  if (g < 1 || g > 136) {
    return false;
  }
  if (ISLAND_PROP_EXCLUDED_GIDS.has(g)) {
    return false;
  }
  /** X / camp marker are placed explicitly — never as generic scatter. */
  if (g === ISLAND_X_MARK_GID || g === ISLAND_FLAG_GID) {
    return false;
  }
  return true;
}

/**
 * Palms / tall wood props — `12-sample-map-overworld.tmx` Object columns (stripGid), not ship.
 */
const ISLAND_PROP_TREE_CANDIDATES: readonly number[] = [];

/**
 * Boulders and rock clusters — away from autotile shore GIDs.
 */
const ISLAND_PROP_ROCK_CANDIDATES: readonly number[] = ISLAND_ROCK_GIDS;

/**
 * Beach clutter: self-contained Kenney beach props (`12-sample-map-overworld.tmx` Objects A/B); fragments blocked via {@link ISLAND_PROP_EXCLUDED_GIDS}.
 */
const ISLAND_PROP_BEACH_CANDIDATES: readonly number[] = [ISLAND_X_MARK_GID, ISLAND_FLAG_GID];

/** Curated, ship-safe island props (for manifest / tests). */
export const ISLAND_PROP_TREE_GIDS: readonly number[] = ISLAND_PROP_TREE_CANDIDATES.filter(allowProp);
export const ISLAND_PROP_ROCK_GIDS: readonly number[] = ISLAND_PROP_ROCK_CANDIDATES.filter(allowProp);
export const ISLAND_PROP_BEACH_GIDS: readonly number[] = ISLAND_PROP_BEACH_CANDIDATES.filter(allowProp);

const allThemed: readonly number[] = [...ISLAND_PROP_TREE_GIDS, ...ISLAND_PROP_ROCK_GIDS, ...ISLAND_PROP_BEACH_GIDS];

function pickFrom(rng: () => number, pool: readonly number[]): number {
  if (pool.length === 0) {
    return TERRAIN_GRASS_GID;
  }
  return pool[Math.floor(rng() * pool.length)] ?? TERRAIN_GRASS_GID;
}

/**
 * Weighted, slot-aware beach prop — not uniform random from all sheet cells.
 * ~38% tree / 28% rock / 34% beach, with phase nudging so clumps are not all one class.
 */
export function pickIslandThemedPropGid(rng: () => number, slotIndex: number): number {
  if (allThemed.length === 0) {
    return TERRAIN_GRASS_GID;
  }
  const t = ISLAND_PROP_TREE_GIDS;
  const r0 = ISLAND_PROP_ROCK_GIDS;
  const b = ISLAND_PROP_BEACH_GIDS;
  const wobble = (slotIndex * 0.19 + (rng() - 0.5) * 0.2) % 1;
  const u = (rng() + wobble) % 1;
  if (t.length > 0 && u < 0.38) {
    return pickFrom(rng, t);
  }
  if (r0.length > 0 && u < 0.66) {
    return pickFrom(rng, r0);
  }
  if (b.length > 0) {
    return pickFrom(rng, b);
  }
  if (t.length > 0) {
    return pickFrom(rng, t);
  }
  if (r0.length > 0) {
    return pickFrom(rng, r0);
  }
  return TERRAIN_GRASS_GID;
}

export function pickNonBlockedDecorGid(rng: () => number): number {
  return pickIslandThemedPropGid(rng, 0);
}
