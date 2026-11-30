import { memo, useMemo, type CSSProperties } from "react";
import { hashStringToUint32 } from "../../utils/hashStringToUint32";
import { MapAgentPlumbobGlyph } from "./mapGlyphSprites";
import { PirateChestSprite } from "./pirates/PirateChestSprite";
import { PirateFootstepsSprite } from "./pirates/PirateFootstepsSprite";
import { PirateUnitSprite } from "./pirates/PirateUnitSprite";
import { useAgentIslandWalk } from "./pirates/useAgentIslandWalk";
import type { AgentMapFigureModel } from "./useAgentMapFigureModel";

type Props = {
  model: AgentMapFigureModel;
  positionAbsoluteX: number;
  positionAbsoluteY: number;
};

/**
 * Plumbob + nameplate (plain text) + status pill above the 16px figure — name stays outside the badge.
 * Parent keeps `model` `useMemo`-stable across stream-only `data` churn.
 */
const AgentUnitMapFigureImpl = function AgentUnitMapFigureImpl(
  props: Props,
) {
  const { model, positionAbsoluteX, positionAbsoluteY } = props;
  const { offsetX, offsetY } = useAgentIslandWalk({
    data: model.dataForNudge,
    anchorX: positionAbsoluteX,
    anchorY: positionAbsoluteY,
  });
  const nudgeStyle = useMemo((): CSSProperties | undefined => {
    if (model.dataForNudge.pirateAnchoredToLand) {
      return undefined;
    }
    if (offsetX === 0 && offsetY === 0) {
      return undefined;
    }
    return { transform: `translate3d(${offsetX}px, ${offsetY}px, 0)` };
  }, [model.dataForNudge.pirateAnchoredToLand, offsetX, offsetY]);

  const skull = model.mapFigureMode === "skull";
  const chestOnLeft = (hashStringToUint32(`pirate-chest|${model.dataForNudge.threadId}`) & 1) === 1;
  const spriteChestRowClass = `cc-unit--kenney__sprite-chest-row${
    chestOnLeft ? " cc-unit--kenney__sprite-chest-row--chest-left" : ""
  }`;

  return (
    <div
      className={["cc-unit--kenney__nudge-group", skull && "cc-unit--kenney__nudge-group--skull"]
        .filter(Boolean)
        .join(" ")}
      style={nudgeStyle}
    >
      <div className="cc-unit--kenney__body">
        <div className="cc-unit--kenney__figure-column">
          <div
            className={["cc-unit--kenney__overhead", skull && "cc-unit--kenney__overhead--skull"]
              .filter(Boolean)
              .join(" ")}
            aria-hidden
          >
            <div className="cc-unit--kenney__plumbob-row">
              {!skull ? (
                <MapAgentPlumbobGlyph className="cc-unit--kenney__glyph cc-unit--kenney__plumbob" />
              ) : null}
              {model.showKeyboardCue ? (
                <span className="cc-unit--kenney__cue cc-font-mono" aria-hidden>
                  J
                </span>
              ) : null}
            </div>
            <span className="cc-unit--kenney__name">{model.figureName}</span>
            <div className="cc-unit--kenney__status-chip">
              <span className="cc-unit--kenney__tag cc-font-mono">{model.tactical}</span>
            </div>
          </div>
          <div className={skull ? "cc-unit--kenney__sprite-chest-row cc-unit--kenney__sprite-chest-row--skull" : spriteChestRowClass}>
            <div className="cc-unit--kenney__sprite-stack">
              {!skull ? (
                <>
                  <PirateFootstepsSprite className="cc-unit--kenney__footsteps cc-unit--kenney__footsteps--trail" />
                  <PirateFootstepsSprite className="cc-unit--kenney__footsteps" />
                </>
              ) : null}
              <PirateUnitSprite
                situation={model.situation}
                mapFigureMode={model.mapFigureMode}
                pirateMapIdleGid={model.pirateMapIdleGid}
                className="cc-unit--kenney__sprite"
              />
            </div>
            {!skull ? (
              <PirateChestSprite
                situation={model.situation}
                className="cc-unit--kenney__chest"
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

function areEqual(prev: Readonly<Props>, next: Readonly<Props>): boolean {
  if (prev.model !== next.model) {
    return false;
  }
  if (prev.positionAbsoluteX !== next.positionAbsoluteX) {
    return false;
  }
  if (prev.positionAbsoluteY !== next.positionAbsoluteY) {
    return false;
  }
  return true;
}

export const AgentUnitMapFigure = memo(AgentUnitMapFigureImpl, areEqual);
