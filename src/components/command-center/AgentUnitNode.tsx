import { useMemo, useRef } from "react";
import { type NodeProps } from "@xyflow/react";
import { AgentMapA11y } from "./AgentMapA11y";
import { useAgentMapFigureModel } from "./useAgentMapFigureModel";
import type { AgentUnitNodeType } from "./commandCenterTypes";

/**
 * Invisible hit target + a11y only: the **visible** Kenney figure is rendered in
 * {@link MapAgentFiguresLayer} in world/flow space (same transform as islands) to avoid
 * compositor flicker over the repainting sea canvas. React Flow still owns drag, selection, and
 * the minimap from this node’s bounds.
 */
export function AgentUnitNode(props: NodeProps<AgentUnitNodeType>) {
  const { data } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const mapModel = useAgentMapFigureModel(data);

  const rootClass = useMemo(
    () =>
      [
        "cc-agent-unit--hit",
        mapModel.situation === "offline" && "cc-agent-unit--hit--offline",
      ]
        .filter(Boolean)
        .join(" "),
    [mapModel.situation],
  );

  return (
    <div
      ref={rootRef}
      className={rootClass}
      data-testid={`cc-unit-${data.threadId}`}
      data-cc-keyboard-cue={data.isKeyboardCommandTarget ? "true" : undefined}
      role="group"
    >
      <AgentMapA11y elRef={rootRef} data={data} />
    </div>
  );
}
