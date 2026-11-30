import { useMemo } from "react";
import { deriveUnitSituation } from "./commandCenterDerive";
import { UNIT_SITUATION_TACTICAL_LABEL } from "./commandCenterA11y";
import { MAP_AGENT_SKULL_TACTICAL_LABEL } from "./mapAgentFigureMode";
import type { AgentIslandWalkInput } from "./pirates/useAgentIslandWalk";
import type { AgentUnitNodeData, MapFigureMode, UnitSituation } from "./commandCenterTypes";

/**
 * React Flow re-passes a new `data` object for this node on many map syncs. Fields like
 * `lastMessagePreview` and `tokenTotal` may change on every stream chunk — that re-renders the
 * whole node and repaints the 16px sprite even though the **map** figure (sprite + overhead callout)
 * only depends on `deriveUnitSituation` inputs and a few labels. This object is
 * `useMemo`-stable across streaming-only changes so a memoed subtree can skip paint.
 */
export type AgentMapFigureModel = {
  situation: UnitSituation;
  mapFigureMode: MapFigureMode;
  dataForNudge: AgentIslandWalkInput;
  pirateMapIdleGid: number;
  /** Full thread display name (CSS handles wrap on the nameplate). */
  figureName: string;
  tactical: string;
  showKeyboardCue: boolean;
};

/** Map nameplate — never empty (some threads arrive with blank `name` briefly). */
function mapFigureDisplayName(name: string, threadId: string): string {
  const trimmed = name.trim();
  const source = trimmed.length > 0 ? trimmed : threadId.trim();
  if (source.length === 0) {
    return "Agent";
  }
  return source;
}

/**
 * @param d Full node data; only situation-driving fields and labels must be listed in deps
 *   inside this hook.
 */
export function useAgentMapFigureModel(d: AgentUnitNodeData): AgentMapFigureModel {
  return useMemo((): AgentMapFigureModel => {
    const situation = deriveUnitSituation(d);
    const mapFigureMode = d.mapFigureMode;
    return {
      situation,
      mapFigureMode,
      dataForNudge: {
        threadId: d.threadId,
        workspaceId: d.workspaceId,
        islandSeed: d.islandSeed,
        mapDecorSeed: d.mapDecorSeed,
        zoneOrigin: d.zoneOrigin,
        pirateAnchoredToLand: d.pirateAnchoredToLand,
      },
      pirateMapIdleGid: d.pirateMapIdleGid,
      figureName: mapFigureDisplayName(d.name, d.threadId),
      tactical:
        mapFigureMode === "skull"
          ? MAP_AGENT_SKULL_TACTICAL_LABEL
          : UNIT_SITUATION_TACTICAL_LABEL[situation],
      showKeyboardCue: d.isKeyboardCommandTarget,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- omit full `d`: stable map figure across streaming-only `data` churn; deps match deriveUnitSituation + labels.
  }, [
    d.threadId,
    d.workspaceId,
    d.islandSeed,
    d.mapDecorSeed,
    d.zoneOrigin.x,
    d.zoneOrigin.y,
    d.pirateAnchoredToLand,
    d.name,
    d.workspaceConnected,
    d.hasApprovalPending,
    d.transcriptLastItemFailed,
    d.isProcessing,
    d.activeToolCount,
    d.isReviewing,
    d.hasUnread,
    d.lastActivityMs,
    d.isKeyboardCommandTarget,
    d.mapFigureMode,
    d.pirateMapIdleGid,
  ]);
}
