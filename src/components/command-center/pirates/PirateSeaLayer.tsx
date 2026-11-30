import { useStore } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { shallow } from "zustand/shallow";
import { hashStringToUint32 } from "../../../utils/hashStringToUint32";
import {
  PIRATE_SEA_CHANNEL_RGB,
  PIRATE_SEA_FLOOR_B_RGB,
  PIRATE_SEA_FLOOR_RGB,
  PIRATE_SEA_FOAM_HIGHLIGHT_RGB,
  PIRATE_SHADE_DARK_RGB,
  rgbCss,
  rgbaCss,
} from "./pirateSeaPalette";
import { PIRATE_MAP_CANVAS_MAX_DPR, PIRATE_TILE_PX } from "./tileSheet";

const PIRATE_MAP_DEBUG_LS_KEY = "caret.pirateMapDebug.v1";
let pirateMapDebugLastLogMs = 0;

const SEA_LS_KEY = "caret.pirateSeaSeed.v1";
const SPECK_MOD = 1900;
const SPECK_HILT = 307;
const FOAM_SPECK_MOD = 5200;
const FOAM_SPECK_HIT = 911;
const DEPTH_MOD = 17;
const DEPTH_HIT = 3;
const DEPTH_ALPHA = 0.11;

/** Pane-wide bed + soft radial edge only — avoids rectangular vignettes that read as a “frame”. */
const SEA_EDGE_VIGNETTE_OUTER_ALPHA = 0.072;

function safeZoom(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    return 1;
  }
  return z;
}

function readOrCreateSeaKey(): string {
  try {
    const existing = localStorage.getItem(SEA_LS_KEY);
    if (existing && existing.length > 0) {
      return existing;
    }
    const next = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(SEA_LS_KEY, next);
    return next;
  } catch {
    return "fallback-sea";
  }
}

function makeSeaPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const o = document.createElement("canvas");
  o.width = 32;
  o.height = 32;
  const octx = o.getContext("2d");
  if (!octx) {
    return null;
  }
  const a = rgbCss(PIRATE_SEA_FLOOR_RGB);
  const b = rgbCss(PIRATE_SEA_FLOOR_B_RGB);
  const foam = rgbCss(PIRATE_SEA_FOAM_HIGHLIGHT_RGB);
  const channel = rgbCss(PIRATE_SEA_CHANNEL_RGB);
  octx.fillStyle = a;
  octx.fillRect(0, 0, 16, 16);
  octx.fillRect(16, 16, 16, 16);
  octx.fillStyle = b;
  octx.fillRect(16, 0, 16, 16);
  octx.fillRect(0, 16, 16, 16);
  const blendMicro = (x: number, y: number, alt: string, alpha: number) => {
    octx.save();
    octx.globalAlpha = alpha;
    octx.fillStyle = alt;
    octx.fillRect(x, y, 8, 8);
    octx.restore();
  };
  blendMicro(0, 0, foam, 0.22);
  blendMicro(8, 8, foam, 0.22);
  blendMicro(16, 0, channel, 0.2);
  blendMicro(24, 8, channel, 0.2);
  blendMicro(0, 16, channel, 0.2);
  blendMicro(8, 24, channel, 0.2);
  blendMicro(16, 16, foam, 0.22);
  blendMicro(24, 24, foam, 0.22);
  octx.globalAlpha = 1;
  octx.fillStyle = foam;
  for (const [cx, cy] of [
    [0, 0],
    [16, 0],
    [0, 16],
    [16, 16],
  ] as const) {
    octx.fillRect(cx, cy, 1, 1);
  }
  return ctx.createPattern(o, "repeat");
}

/**
 * Sea pattern in **flow/world space**; pan/zoom lives on `PirateMapWorldShell` (same compositing
 * path as islands). The wrap is **positioned at world (−tx/z, −ty/z)** with size **pane ÷ zoom** so
 * the sea plane aligns with the viewport (fitView padding uses positive `ty`; inset-0 sea would start
 * at screen y = `ty` and leave a flat band above the grid). Canvas CTM maps the frustum into the
 * bitmap; vignette is in bitmap space.
 */
export function PirateSeaLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const seaKeyRef = useRef<string | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 0 });
  const rafRef = useRef(0);
  const wRef = useRef(0);
  const hRef = useRef(0);
  const paneWRef = useRef(0);
  const paneHRef = useRef(0);
  const trRef = useRef<[number, number, number]>([0, 0, 1]);
  const patternRef = useRef<CanvasPattern | null>(null);

  const { width: flowW, height: flowH, transform } = useStore(
    (s) => ({ width: s.width, height: s.height, transform: s.transform }),
    shallow,
  );

  const seaWrapStyle = useMemo(() => {
    const z = safeZoom(transform[2]);
    const [tx, ty] = transform;
    const left = -tx / z;
    const top = -ty / z;
    const width = flowW / z;
    const height = flowH / z;
    return {
      position: "absolute" as const,
      left,
      top,
      width,
      height,
      pointerEvents: "none" as const,
      zIndex: 0,
    };
  }, [flowW, flowH, transform]);

  const runPaint = useCallback(() => {
    const c = canvasRef.current;
    if (!c) {
      return;
    }
    const cw = wRef.current;
    const ch = hRef.current;
    const vpW = paneWRef.current;
    const vpH = paneHRef.current;
    const [tx, ty, zoomRaw] = trRef.current;
    const zoom = safeZoom(zoomRaw);
    if (cw < 2 || ch < 2 || vpW < 2 || vpH < 2) {
      return;
    }
    const dpr =
      typeof window !== "undefined"
        ? Math.min(PIRATE_MAP_CANVAS_MAX_DPR, window.devicePixelRatio || 1)
        : 1;
    const last = sizeRef.current;
    if (last.w !== cw || last.h !== ch || last.dpr !== dpr) {
      last.w = cw;
      last.h = ch;
      last.dpr = dpr;
      c.width = Math.max(1, Math.floor(cw * dpr));
      c.height = Math.max(1, Math.floor(ch * dpr));
      c.style.width = `${cw}px`;
      c.style.height = `${ch}px`;
    }
    const ctx = c.getContext("2d");
    if (!ctx) {
      return;
    }
    if (patternRef.current == null) {
      const built = makeSeaPattern(ctx);
      if (built) {
        patternRef.current = built;
      }
    }
    const pat = patternRef.current;

    const x0 = -tx / zoom;
    const y0 = -ty / zoom;
    const x1 = (vpW - tx) / zoom;
    const y1 = (vpH - ty) / zoom;

    try {
      if (localStorage.getItem(PIRATE_MAP_DEBUG_LS_KEY) === "1") {
        const now = Date.now();
        if (now - pirateMapDebugLastLogMs >= 500) {
          pirateMapDebugLastLogMs = now;
          console.debug("PirateSeaLayer", { tx, ty, zoom, dpr, cw, ch, vpW, vpH });
        }
      }
    } catch {
      // ignore
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    /* World space: origin at (x0,y0) so the visible viewport window maps onto [0…cw]×[0…ch]. */
    ctx.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);

    ctx.fillStyle = rgbCss(PIRATE_SEA_FLOOR_RGB);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

    /* Extend pattern/specks past the camera slice when zoom > 1 so the checkerboard is continuous. */
    const gx0 = Math.min(0, x0);
    const gy0 = Math.min(0, y0);
    const gx1 = Math.max(vpW, x1);
    const gy1 = Math.max(vpH, y1);
    const gFillW = gx1 - gx0;
    const gFillH = gy1 - gy0;

    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(gx0, gy0, gFillW, gFillH);
    }

    const t0x = Math.floor(gx0 / PIRATE_TILE_PX) - 1;
    const t1x = Math.ceil(gx1 / PIRATE_TILE_PX) + 1;
    const t0y = Math.floor(gy0 / PIRATE_TILE_PX) - 1;
    const t1y = Math.ceil(gy1 / PIRATE_TILE_PX) + 1;

    if (seaKeyRef.current == null) {
      seaKeyRef.current = readOrCreateSeaKey();
    }
    const seaKey = seaKeyRef.current;
    const shade = rgbCss(PIRATE_SHADE_DARK_RGB);
    const channelCss = rgbCss(PIRATE_SEA_CHANNEL_RGB);
    const foamCss = rgbCss(PIRATE_SEA_FOAM_HIGHLIGHT_RGB);
    for (let tyCell = t0y; tyCell <= t1y; tyCell += 1) {
      for (let txCell = t0x; txCell <= t1x; txCell += 1) {
        const wx = txCell * PIRATE_TILE_PX;
        const wy = tyCell * PIRATE_TILE_PX;

        const hDepth = hashStringToUint32(`${seaKey}|dp|${txCell}|${tyCell}`);
        if (hDepth % DEPTH_MOD === DEPTH_HIT) {
          ctx.save();
          ctx.globalAlpha = DEPTH_ALPHA;
          ctx.fillStyle = channelCss;
          ctx.fillRect(wx, wy, PIRATE_TILE_PX, PIRATE_TILE_PX);
          ctx.restore();
        }

        const h0 = hashStringToUint32(`${seaKey}|sp|${txCell}|${tyCell}`);
        if (h0 % SPECK_MOD === SPECK_HILT) {
          ctx.fillStyle = shade;
          const j = (h0 >> 3) & 3;
          const k = (h0 >> 5) & 3;
          ctx.fillRect(wx + 6 + j, wy + 5 + k, 2, 2);
        }

        const hFoam = hashStringToUint32(`${seaKey}|fm|${txCell}|${tyCell}`);
        if (hFoam % FOAM_SPECK_MOD === FOAM_SPECK_HIT) {
          ctx.fillStyle = foamCss;
          const u = (hFoam >> 7) & 15;
          const v = (hFoam >> 11) & 15;
          ctx.fillRect(wx + u, wy + v, 1, 1);
        }
      }
    }

    /* Vignette + sky in **bitmap** space (edges of the physical viewport after zoom compensation). */
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = cw * 0.5;
    const cy = ch * 0.5;
    const rOuter = Math.max(cw, ch) * 0.78;
    const rInner = rOuter * 0.42;
    const atmo = ctx.createRadialGradient(cx, cy, rInner, cx, cy, rOuter);
    atmo.addColorStop(0, rgbaCss(PIRATE_SEA_CHANNEL_RGB, 0));
    atmo.addColorStop(0.55, rgbaCss(PIRATE_SEA_CHANNEL_RGB, 0));
    atmo.addColorStop(1, rgbaCss(PIRATE_SHADE_DARK_RGB, SEA_EDGE_VIGNETTE_OUTER_ALPHA));
    ctx.fillStyle = atmo;
    ctx.fillRect(0, 0, cw, ch);

    const skyH = ch * 0.22;
    const sky = ctx.createLinearGradient(0, 0, 0, skyH);
    sky.addColorStop(0, rgbaCss(PIRATE_SEA_CHANNEL_RGB, 0.045));
    sky.addColorStop(1, rgbaCss(PIRATE_SEA_CHANNEL_RGB, 0));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cw, skyH);
  }, []);

  const schedulePaint = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      runPaint();
    });
  }, [runPaint]);

  useLayoutEffect(() => {
    const z = safeZoom(transform[2]);
    paneWRef.current = flowW;
    paneHRef.current = flowH;
    wRef.current = flowW / z;
    hRef.current = flowH / z;
    trRef.current = [transform[0], transform[1], transform[2]];
    schedulePaint();
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [flowW, flowH, transform, schedulePaint]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onResize = () => schedulePaint();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [schedulePaint]);

  return (
    <div className="pirate-sea-wrap" style={seaWrapStyle}>
      <canvas
        ref={canvasRef}
        className="pirate-sea-canvas"
        width={1}
        height={1}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          verticalAlign: "top",
          imageRendering: "auto",
        }}
        aria-hidden
      />
    </div>
  );
}
