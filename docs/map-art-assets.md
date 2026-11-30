# Map art assets (sprites & decals)

## CC0-first sources

Prefer **CC0** (public domain dedication) to avoid legal overhead in builds and releases.

- **[Kenney](https://kenney.nl/assets)** — large CC0 game asset packs; many tilesets and UI sprites; consistent style within a pack.
- **OpenGameArt** — [advanced search, license = CC0](https://opengameart.org/art-search-advanced?field_art_licenses_tid%5B%5D=5) (confirm each asset’s on-page license and README).
- **itch.io** — search or browse [CC0 collections](https://itch.io/game-assets/free/tag-cc0) / tag `cc0`; read each page’s license text before use.

Always download from the **author’s stated license** (page README or pack `license.txt`), not from reposts.

## License hygiene (non-CC0)


| License      | Implication                                                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CC BY**    | Attribution required — add author, work title, and link in app **About** and/or a `NOTICE` (or `THIRD_PARTY_NOTICES`) file shipped with the app.                                             |
| **CC BY-SA** | Share-alike — derivations and often combined work may need to be under CC BY-SA; risky for a typical proprietary or mixed-license app. Prefer CC0 or a permissive license if you are unsure. |
| **NC / ND**  | Non-commercial or no-derivatives — usually incompatible with a commercial product or modified sprites.                                                                                       |


For anything other than CC0, document **author, license, source URL, and** (if BY) **exact attribution string** the license asks for, then mirror that in **About** and/or **NOTICE** so releases stay compliant.

## Vite + Tauri: where files live

- `**public/`** — files are copied to the build output **as-is** and referenced by **root-relative URL** (e.g. `src="/map-decals/zone-foo.webp"`). Good for **optional** or **replaceable** art you might swap without re-importing, or for paths constructed at runtime.
- `**import img from './x.png'`** (or `new URL('./x.png', import.meta.url)`) — Vite **processes** the asset, may **hash the filename** in production, and gives you a stable module URL. Use for **bundled** icons/sprites that are part of the shipped UI and referenced from TS/TSX/CSS.

Tauri’s webview loads the Vite build; both patterns work. Choose `public/` for large optional decals; choose `import` for tight coupling and cache-busting of small, always-shipped art.

## Grid / spritesheet tips

- Prefer **power-of-two** dimensions when targeting GPU-friendly paths (e.g. 256×256, 512×512) if you control export.
- **Consistent cell size** — define tile width/height in one place; index frames as `frame = y * columns + x`.
- **Padding** — one-pixel **extruded border** (duplicate edge pixels) between tiles if you use linear filtering, to avoid bleeding between cells.
- **Trim alpha** in the editor for loose sprites; for **tight grids**, keep a fixed grid and empty cells as transparent.
- **PNG** for alpha; **WebP** (lossless or quality ~80–90) for smaller size when the runtime supports it.

## Attribution in the app

If you use **non-CC0** or **CC BY** art: add a short section in **About** (or equivalent) and, for enterprise hygiene, a `**NOTICE` / third-party** file in the repo root that ships with the binary listing names, licenses, and links. CC0 can still mention “optional credits” in About if you want to thank authors.

See also: `public/map-decals/README.md` for optional zone decals in this repo. The app ships a **project-original** tiled hatch (`public/map-decals/zone-hatch.svg`) as the default zone texture. **Each workspace** gets a deterministic **phase offset** on that hatch (from its id) so zones read as distinct tiles with **no manual setup**. You can still replace the SVG or add CC0 rasters later if you want richer art.

## Inline map glyphs (React)

Thread **units**, **workspace zones**, and **waypoints** on the main canvas use `**src/components/command-center/mapGlyphSprites.tsx`**: small **inline SVG** components tinted with `**currentColor`** so `.cc-unit--situation-*` / `.cc-zone--situation-*` rules stay authoritative. The **minimap** reuses the same *silhouette language* via `**clip-path`** on XYFlow’s minimap rects (`cc-minimap-node--unit|deck|waypoint` in `CommandCenterView` + `command-center.css`) — swap those shapes there if you change the main glyphs.