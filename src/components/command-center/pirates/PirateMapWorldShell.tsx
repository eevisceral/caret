import { useStore } from "@xyflow/react";
import { useMemo, type ReactNode } from "react";

/** Stable reference — avoids allocating a new style object when only pan/zoom changes. */
const PIRATE_MAP_WORLD_SHELL_OUTER_STYLE = {
  position: "absolute" as const,
  inset: 0,
  pointerEvents: "none" as const,
  overflow: "visible" as const,
  zIndex: 0,
};

function safeZoom(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    return 1;
  }
  return z;
}

/**
 * One {@link https://developer.mozilla.org/en-US/docs/Web/CSS/transform CSS transform} for all
 * pirate “world” layers (sea canvas, procedural islands, agent figures). React Flow stores the same
 * tuple as `.react-flow__viewport`; duplicating it on a canvas CTM (`setTransform(zoom*dpr, tx*dpr, …)`)
 * while islands use this matrix in CSS caused WebKit subpixel compositing seams (“hairline”).
 *
 * Inner fills the pane; {@link PirateSeaLayer} positions itself at world `(-tx/z, -ty/z)` with size
 * `pane/z` so the visible frustum maps to the screen (no untextured band when `ty`/`tx` offset the graph).
 */
export function PirateMapWorldShell(props: { children: ReactNode }) {
  const { children } = props;
  const transform = useStore((s) => s.transform);
  const [tx, ty, zRaw] = transform;
  const z = safeZoom(zRaw);

  const innerStyle = useMemo(
    () => ({
      position: "absolute" as const,
      inset: 0,
      pointerEvents: "none" as const,
      overflow: "visible" as const,
      transform: `translate3d(${tx}px, ${ty}px, 0) scale(${z})`,
      transformOrigin: "0 0" as const,
    }),
    [tx, ty, z],
  );

  return (
    <div className="cc-pirate-map-world-shell" style={PIRATE_MAP_WORLD_SHELL_OUTER_STYLE}>
      <div className="cc-pirate-map-world" style={innerStyle}>
        {children}
      </div>
    </div>
  );
}
