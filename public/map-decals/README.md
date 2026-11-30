# Map decals (optional)

This folder is for **optional** background / zone **PNG**, **WebP**, or small **SVG** patterns. Nothing here is required for the app to run.

## `zone-hatch.svg` (tactical grid)

- **`zone-hatch.svg`** is a **project-original** (repo-authored) tile: fine **cross-hatch** lines, low-opacity strokes, no text — intended as a **zone background** under map / HUD chrome.
- It is **not** third-party art. The app **offsets** this pattern per workspace automatically (hash of workspace id → CSS `background-position`); you do not need per-project files for differentiation.
- If you prefer packaged tiles later, you can **swap** this SVG or layer **CC0** rasters; see `docs/map-art-assets.md`.

## Dropping files

- Prefer **WebP** (smaller) or **PNG** (broad compatibility).
- **Do not** commit large binaries without an explicit maintainer decision — keep the repo small; use Git LFS or an external store if assets grow.

## Filename convention (placeholder)

When the feature wires decals to zones, a predictable naming scheme will apply, for example:

- `zone-<id>.webp` or `zone-<slug>.png`

Until that mapping exists in code, use **lowercase slugs, hyphens, no spaces** (e.g. `zone-forest-edge.webp`) so renames are minimal later.

## URL note

Vite serves `public/` at the **site root**: a file here is requested as `/map-decals/<filename>`.
