import { agentUnitIsBusy } from "./commandCenterDerive";
import type { AgentUnitNodeData, MapFigureMode } from "./commandCenterTypes";
import { PIRATE_TILE_PX } from "./pirates/tileSheet";

/** Persisted map pin + this much inactivity → compact skull figure (GID 123). */
export const MAP_AGENT_SKULL_AFTER_MS = 60 * 60 * 1000;
/** After skull window, omit map node (pin retained) until `lastActivityMs` is fresh again. */
export const MAP_AGENT_HIDE_AFTER_MS = 2 * 60 * 60 * 1000;

/** Short tactical chip when `mapFigureMode === "skull"` (matches other labels’ brevity). */
export const MAP_AGENT_SKULL_TACTICAL_LABEL = "LAST";

/**
 * React Flow / minimap bounds for skull units — ~one land tile wide, short hit target (figures overflow visible).
 */
export const MAP_AGENT_SKULL_NODE_WIDTH = PIRATE_TILE_PX;
export const MAP_AGENT_SKULL_NODE_HEIGHT = PIRATE_TILE_PX;

/** Idle enough for skull/hide: no approval, error tail, review, or in-flight work. */
export function agentUnitIsQuietForSkull(d: AgentUnitNodeData): boolean {
  if (d.hasApprovalPending) {
    return false;
  }
  if (d.transcriptLastItemFailed) {
    return false;
  }
  if (d.isReviewing) {
    return false;
  }
  return !agentUnitIsBusy(d);
}

export function persistedAgentInactiveMs(d: AgentUnitNodeData, nowMs: number): number {
  return nowMs - d.lastActivityMs;
}

export function shouldHidePersistedAgentOnMap(
  d: AgentUnitNodeData,
  hasPersistedMapPin: boolean,
  nowMs: number,
): boolean {
  if (!hasPersistedMapPin) {
    return false;
  }
  if (!agentUnitIsQuietForSkull(d)) {
    return false;
  }
  return persistedAgentInactiveMs(d, nowMs) >= MAP_AGENT_HIDE_AFTER_MS;
}

export function shouldUseSkullFigure(
  d: AgentUnitNodeData,
  hasPersistedMapPin: boolean,
  nowMs: number,
): boolean {
  if (!hasPersistedMapPin) {
    return false;
  }
  if (!agentUnitIsQuietForSkull(d)) {
    return false;
  }
  const inactive = persistedAgentInactiveMs(d, nowMs);
  return inactive >= MAP_AGENT_SKULL_AFTER_MS && inactive < MAP_AGENT_HIDE_AFTER_MS;
}

export function mapFigureModeForAgent(
  d: AgentUnitNodeData,
  hasPersistedMapPin: boolean,
  nowMs: number,
): MapFigureMode {
  return shouldUseSkullFigure(d, hasPersistedMapPin, nowMs) ? "skull" : "full";
}
