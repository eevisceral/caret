# Kenney Island Tile Spec

This is the enforced tile contract for command-map island terrain, water, decor, and characters.

Use these semantics instead of raw GIDs in map logic whenever possible.

## Island Terrain (Sand Floor)

- `sandfloor-full-a` -> GID `001`
- `sandfloor-full-b` -> GID `002`
- `sandfloor-full-c` -> GID `003`
- `sandfloor-full-d` -> GID `022`

Shoreline pieces (water-adjacent edges):

- `sandfloor-top-left-convex-shore` -> GID `004` (water on left and above)
- `sandfloor-top-shore` -> GID `005` (water above)
- `sandfloor-top-right-convex-shore` -> GID `006` (water on right and above)
- `sandfloor-left-shore` -> GID `021` (water on left)
- `sandfloor-right-shore` -> GID `023` (water on right)
- `sandfloor-bottom-left-convex-shore` -> GID `038` (water on left and below)
- `sandfloor-bottom-shore` -> GID `039` (water below)
- `sandfloor-bottom-right-convex-shore` -> GID `040` (water on right and below)

## Water Terrain (Sea Floor)

- `seafloor-full` -> GID `018`
- `seafloor-full-alt` -> GID `019`
- `seafloor-full-alt-2` -> GID `020`

## Water Decor (Allowed Only)

- GID `121` shark fin
- GID `035` large water boulder
- GID `036` two smaller water boulders
- GID `071` two-fish shadow
- GID `054` small water boulders
- GID `037` two line shadows
- GID `091` floating bottle in water (singleton per workspace island)
- Water boulder group (must stay a 2x2 pair-set, never single-tile):
  - GID `052` top-left
  - GID `053` top-right
  - GID `069` bottom-left
  - GID `070` bottom-right

## Land Decor (Allowed Only)

- GID `055` rough sand patch
- GID `087` anchor
- GID `119` x-mark
- Large flag pair: top GID `092` + bottom GID `109` (must always be stacked)
- Small palm tree: GID `089` (standalone, no stacked base)
- Large palm pair: top GID `090` + bottom GID `106` **or** `107` (must be stacked; bottoms are interchangeable)
- GID `111` large rock boulder (interior rock scatter)
- GID `110` medium rock boulder (interior rock scatter)
- GID `105` gold pile (at most one per island)

## Character Tiles

- GID `125` mermaid (do not use for map agents)
- GID `126` female pirate (default map agent)
- GID `127` male pirate (review variant)
- GID `128` male pirate alternate
- GID `093` footsteps marker
- GID `123` skull — **persisted map pin only**, when the thread is quiet (no approval, review, error tail, or in-flight tools) and inactive ~1h–2h by `updatedAt`: compact 1×1 “last chance” figure (no chest). Do **not** use in terrain or decor pools. After ~2h inactive the map unit is hidden but the saved pin is kept so a fresh `updatedAt` restores the agent on the same tile.

## Thread Status Chest Tiles

- GID `134` treasure chest fully open
- GID `135` treasure chest halfway open/closed
- GID `136` treasure chest fully closed

## Enforcement Rules

- Islands are always sandfloor tiles, never seafloor tiles.
- Sea background is always seafloor tiles/colors, never sandfloor tiles/colors.
- Shore masks map directly to the listed shoreline GIDs.
- Small palm (GID `089`) is rendered as a standalone 1x1 decor tile.
- Large palm (GID `090`) is always rendered as a stacked top+bottom in one column, with interchangeable base GID `106` or `107`.
- Runtime decor pools must stay inside the allowed lists above.
- Runtime water scatter should favor boulders (`035/036/054`) so islands read less empty.
- Water decor requires a shoreline buffer: at least one full water-tile gap from any shoreline before placement.
- Water decor requires a map-edge buffer: at least one full tile gap from workspace perimeter tiles.
- Water decor distribution should prioritize broad open-water coverage with spacing to avoid obvious clumping.
- Floating bottle (`091`) may appear at most once per workspace island.
- Water boulder group (`052/053/069/070`) must render only as one complete 2x2 object.
- Each workspace island may place at most one water boulder group.
- Each island may place at most one each of: rough sand patch (`055`), anchor (`087`), and x-mark (`119`).
- Large flag must always render as paired top+bottom (`092` above `109`), never as a single tile.
- Each map agent gets one chest sprite rendered beside the character (skull idle state omits the chest).
- Chest status mapping for agents:
  - `idle` (hold/ready) -> closed chest (`136`)
  - `running` (actively working) -> open chest (`134`)
  - transitional statuses (`attention`, `review`, `unread`) -> half-open chest (`135`)
  - offline/error/stale fallback -> closed chest (`136`)
