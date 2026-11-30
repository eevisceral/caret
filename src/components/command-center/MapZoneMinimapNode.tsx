import type { NodeProps } from "@xyflow/react";
import type { MapZoneMinimapNodeType } from "./commandCenterTypes";

/**
 * Workspace deck footprint for React Flow bounds + minimap only. Islands render in
 * {@link WorkspaceIslandsMapLayer}; this node stays non-interactive.
 */
export function MapZoneMinimapNode(_props: NodeProps<MapZoneMinimapNodeType>) {
  return (
    <div
      className="cc-map-zone-minimap-hit"
      aria-hidden
    />
  );
}
