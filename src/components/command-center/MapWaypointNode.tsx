import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { MapWaypointNodeType } from "./commandCenterTypes";
import { CommandMapWaypointGlyph } from "./mapGlyphSprites";

export const MapWaypointNode = memo(function MapWaypointNode(
  props: NodeProps<MapWaypointNodeType>,
) {
  const { data } = props;
  return (
    <div
      className="cc-waypoint"
      data-testid={`cc-waypoint-${data.waypointId}`}
      role="group"
      aria-label={`Map pin ${data.label}`}
    >
      <CommandMapWaypointGlyph className="cc-waypoint__pin" accent={data.color} />
      <span className="cc-waypoint__label cc-font-mono">{data.label}</span>
    </div>
  );
});
