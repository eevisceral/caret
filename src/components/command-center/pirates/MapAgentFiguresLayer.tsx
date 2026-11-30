import { memo, useMemo } from "react";
import {
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
} from "../../../utils/commandMapLayout";
import { MapWorldAgentUnit } from "../MapWorldAgentUnit";
import type { AgentUnitNodeType, CommandCenterFlowNode } from "../commandCenterTypes";

type Props = {
  nodes: CommandCenterFlowNode[];
  /** Flow node id for the app-selected thread; figures must not use `n.selected` (avoids RF selection box). */
  activeAgentFlowNodeId: string | null;
};

/**
 * Renders thread unit **figures** in flow/world coordinates while React Flow nodes remain invisible
 * hit targets only. Pan/zoom is applied by {@link PirateMapWorldShell}.
 */
export const MapAgentFiguresLayer = memo(function MapAgentFiguresLayer(
  props: Props,
) {
  const { nodes, activeAgentFlowNodeId } = props;

  const agentNodes = useMemo(
    () => nodes.filter((n): n is AgentUnitNodeType => n.type === "agentUnit"),
    [nodes],
  );

  if (agentNodes.length === 0) {
    return null;
  }

  return (
    <div
      className="cc-map-agents-layer"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <div
        className="cc-map-agents-world"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
        }}
      >
        {agentNodes.map((n) => {
          const x = n.position.x;
          const y = n.position.y;
          const wRaw = n.width ?? n.measured?.width;
          const hRaw = n.height ?? n.measured?.height;
          const mountW =
            typeof wRaw === "number" && Number.isFinite(wRaw) && wRaw > 0
              ? wRaw
              : AGENT_UNIT_NODE_WIDTH;
          const mountH =
            typeof hRaw === "number" && Number.isFinite(hRaw) && hRaw > 0
              ? hRaw
              : AGENT_UNIT_NODE_HEIGHT;
          return (
            <div
              key={n.id}
              className="cc-map-agent-mount"
              style={{
                position: "absolute",
                left: x,
                top: y,
                width: mountW,
                height: mountH,
              }}
            >
              <MapWorldAgentUnit
                data={n.data}
                selected={n.id === activeAgentFlowNodeId}
                positionAbsoluteX={x}
                positionAbsoluteY={y}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
});
