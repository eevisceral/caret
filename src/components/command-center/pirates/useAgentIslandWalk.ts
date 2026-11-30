import { useMemo } from "react";
import { hashStringToUint32 } from "../../../utils/hashStringToUint32";
import { agentUnitFlowTopLeftForLandCell, workspaceDeckDimensions } from "../../../utils/commandMapLayout";
import type { AgentUnitNodeData } from "../commandCenterTypes";
import { buildIslandLandFromSeed, firstFullSandfloorCellInModel, type IslandLandModel } from "./islandLandGrid";
import { pickOpenInteriorSpawnCell } from "./islandSpawnCells";

/** All fields the walk hook reads; callers can pass a narrow `Pick` from map figure model. */
export type AgentIslandWalkInput = Pick<
  AgentUnitNodeData,
  "islandSeed" | "mapDecorSeed" | "workspaceId" | "threadId" | "zoneOrigin" | "pirateAnchoredToLand"
>;

type Args = {
  data: AgentIslandWalkInput;
  anchorX: number;
  anchorY: number;
};

/**
 * Nudges a legacy pinned node so the 16px figure lines up on a land tile. New threads set
 * `pirateAnchoredToLand: true` and use RF `position` on the land cell, so this returns 0,0.
 */
export function useAgentIslandWalk(
  args: Args,
): { cell: { tx: number; ty: number }; offsetX: number; offsetY: number } {
  const { data, anchorX, anchorY } = args;
  const dim = useMemo(() => workspaceDeckDimensions(), []);
  const model: IslandLandModel = useMemo(
    () => buildIslandLandFromSeed(data.islandSeed, dim.width, dim.height),
    [data.islandSeed, dim.width, dim.height],
  );
  const cell = useMemo(() => {
    const salt = hashStringToUint32(
      `spawn|${data.workspaceId}|${data.threadId}|${data.islandSeed}`,
    );
    return (
      pickOpenInteriorSpawnCell(model, data.islandSeed, data.mapDecorSeed, salt) ??
      firstFullSandfloorCellInModel(model) ?? { tx: 0, ty: 0 }
    );
  }, [data.workspaceId, data.threadId, data.islandSeed, data.mapDecorSeed, model]);

  const { x: worldX, y: worldY } = useMemo(
    () => agentUnitFlowTopLeftForLandCell({ x: data.zoneOrigin.x, y: data.zoneOrigin.y }, cell.tx, cell.ty),
    [data.zoneOrigin.x, data.zoneOrigin.y, cell.tx, cell.ty],
  );

  if (data.pirateAnchoredToLand) {
    return { cell, offsetX: 0, offsetY: 0 };
  }

  return {
    cell,
    offsetX: worldX - anchorX,
    offsetY: worldY - anchorY,
  };
}
