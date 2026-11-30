import { useMemo, type CSSProperties } from "react";
import { AgentUnitMapFigure } from "./AgentUnitMapFigure";
import { useAgentMapFigureModel } from "./useAgentMapFigureModel";
import type { AgentUnitNodeData } from "./commandCenterTypes";

type Props = {
  data: AgentUnitNodeData;
  selected: boolean;
  positionAbsoluteX: number;
  positionAbsoluteY: number;
};

/**
 * Renders the visible map figure in **flow / world** space (same transform as
 * {@link WorkspaceIslandsMapLayer}), not as React Flow’s transformed node child — avoids
 * compositor flicker over the repainting sea canvas.
 */
export function MapWorldAgentUnit(props: Props) {
  const { data, selected, positionAbsoluteX, positionAbsoluteY } = props;
  const mapModel = useAgentMapFigureModel(data);

  const rootClass = useMemo(() => {
    const { situation } = mapModel;
    const fogged = situation === "offline";
    const alertBlink = situation === "attention";
    const busyBreathe = situation === "busy";
    return [
      "cc-unit",
      "cc-unit--kenney",
      mapModel.mapFigureMode === "skull" && "cc-unit--kenney--skull",
      selected && "cc-unit--selected",
      `cc-unit--situation-${situation}`,
      fogged && "cc-unit--fogged",
      alertBlink && "cc-unit--alert",
      mapModel.showKeyboardCue && "cc-unit--keyboard-cue",
      busyBreathe && "cc-unit--busy",
    ]
      .filter(Boolean)
      .join(" ");
  }, [mapModel, selected]);

  const mountStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  };

  return (
    <div
      className={rootClass}
      data-cc-map-active={selected ? "true" : undefined}
      data-cc-keyboard-cue={data.isKeyboardCommandTarget ? "true" : undefined}
      style={mountStyle}
    >
      <AgentUnitMapFigure
        model={mapModel}
        positionAbsoluteX={positionAbsoluteX}
        positionAbsoluteY={positionAbsoluteY}
      />
    </div>
  );
}
