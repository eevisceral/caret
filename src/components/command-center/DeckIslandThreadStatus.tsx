import { memo } from "react";
import { deriveUnitSituation } from "./commandCenterDerive";
import { unitSituationAria, UNIT_SITUATION_TACTICAL_LABEL } from "./commandCenterA11y";
import { MAP_AGENT_SKULL_TACTICAL_LABEL } from "./mapAgentFigureMode";
import type { AgentUnitNodeData, UnitSituation } from "./commandCenterTypes";
import { CommandMapUnitGlyph } from "./mapGlyphSprites";

export type DeckIslandThreadStatusProps = {
  data: AgentUnitNodeData;
  /** e.g. `cc-command-bar__thread-status` for compact strip layout */
  className?: string;
};

function threadStatusRootClass(situation: UnitSituation): string {
  return [
    "cc-deck-island__thread-status",
    `cc-deck-island__thread-status--${situation}`,
    situation === "attention" && "cc-deck-island__thread-status--alert",
    situation === "busy" && "cc-deck-island__thread-status--busy",
    situation === "offline" && "cc-deck-island__thread-status--fogged",
  ]
    .filter(Boolean)
    .join(" ");
}

export const DeckIslandThreadStatus = memo(function DeckIslandThreadStatus({
  data,
  className: extraClass,
}: DeckIslandThreadStatusProps) {
  const situation = deriveUnitSituation(data);
  const tactical =
    data.mapFigureMode === "skull"
      ? MAP_AGENT_SKULL_TACTICAL_LABEL
      : UNIT_SITUATION_TACTICAL_LABEL[situation];
  const aria = unitSituationAria(situation);
  return (
    <div
      className={[threadStatusRootClass(situation), extraClass].filter(Boolean).join(" ")}
      role="status"
      data-testid="cc-deck-island-thread-status"
      aria-label={aria}
      title={aria}
    >
      <span className="cc-deck-island__thread-status__label" aria-hidden>
        {tactical}
      </span>
      <CommandMapUnitGlyph
        density="compact"
        className="cc-deck-island__thread-status__glyph"
      />
    </div>
  );
});
