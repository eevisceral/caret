import type { CSSProperties } from "react";
import { AGENT_UNIT_NODE_WIDTH } from "./commandMapLayout";

/** FNV-1a 32-bit — stable hash for deterministic per-workspace map visuals. */
export function hashWorkspaceId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * CSS custom properties for `.cc-zone` so each workspace tile reads uniquely
 * without manual assets (hatch phase shift within tile size).
 */
export function zoneDeckStyleVariables(workspaceId: string): CSSProperties {
  const h = hashWorkspaceId(workspaceId);
  const tile = AGENT_UNIT_NODE_WIDTH;
  const phaseX = h % tile;
  const phaseY = (h >>> 8) % tile;
  return {
    ["--cc-zone-hatch-phase-x" as string]: `${phaseX}px`,
    ["--cc-zone-hatch-phase-y" as string]: `${phaseY}px`,
  };
}
