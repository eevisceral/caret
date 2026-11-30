import { useLayoutEffect, type RefObject } from "react";
import { isMacPlatform } from "../../utils/platformPaths";
import { deriveUnitSituation } from "./commandCenterDerive";
import type { AgentUnitNodeData, AgentUnitNodeType, UnitSituation } from "./commandCenterTypes";
import { unitSituationAria, UNIT_SITUATION_TACTICAL_LABEL } from "./commandCenterA11y";
import { MAP_AGENT_SKULL_TACTICAL_LABEL } from "./mapAgentFigureMode";

function formatTok(n: number | null): string {
  if (n == null || Number.isNaN(n)) {
    return "—";
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1)}k`;
  }
  return String(n);
}

function buildDetailTitle(
  data: AgentUnitNodeType["data"],
  situation: UnitSituation,
): string {
  const step = data.planStepLabel?.trim();
  const prev = data.lastMessagePreview?.trim();
  const bits = [
    data.workspaceName,
    data.modelBadge,
    step ? `Step: ${step}` : null,
    prev && prev.length > 0 && prev !== "—" ? `Last: ${prev}` : null,
    `Tokens: ${formatTok(data.tokenTotal)}`,
  ];
  const head =
    data.mapFigureMode === "skull"
      ? `${MAP_AGENT_SKULL_TACTICAL_LABEL} · idle — resume before map hides`
      : UNIT_SITUATION_TACTICAL_LABEL[situation];
  return [head, ...bits.filter(Boolean)].join(" · ");
}

function agentAccessibilityLabel(
  data: AgentUnitNodeType["data"],
  situation: UnitSituation,
  progress: number | null | undefined,
): string {
  const parts: string[] = [];
  if (data.mapFigureMode === "skull") {
    parts.push(
      "Inactive on the map for a long time; last chance to resume before this pin hides from the chart",
    );
  }
  parts.push(`${data.name} pirate agent`, unitSituationAria(situation));
  if (situation === "busy") {
    if (data.isProcessing && data.activeToolCount > 0) {
      parts.push("streaming and tools in flight");
    } else if (data.isProcessing) {
      parts.push("streaming reply");
    } else if (data.activeToolCount > 0) {
      parts.push(
        `${data.activeToolCount} tool call${data.activeToolCount === 1 ? "" : "s"} in flight`,
      );
    }
  }
  if (progress != null) {
    parts.push(`${progress}% plan`);
  } else {
    parts.push("no plan steps");
  }
  if (data.isKeyboardCommandTarget) {
    const jKbd = isMacPlatform() ? "Command+J" : "Control+J";
    parts.push(`keyboard approval target; ${jKbd} to focus`);
  }
  parts.push(`workspace ${data.workspaceName}`);
  const tokHud = formatTok(data.tokenTotal);
  parts.push(tokHud === "—" ? "token count unknown" : `${tokHud} tokens`);
  if (data.planStepLabel?.trim()) {
    parts.push(`step: ${data.planStepLabel.trim()}`);
  }
  if (data.lastMessagePreview?.trim()) {
    const p = data.lastMessagePreview.trim();
    parts.push(p.length > 96 ? `last: ${p.slice(0, 93)}…` : `last: ${p}`);
  }
  return parts.join(". ");
}

type Props = {
  data: AgentUnitNodeData;
  elRef: RefObject<HTMLDivElement | null>;
};

/**
 * Pushes `title` / `aria-label` in layout without re-rendering the map figure (sprite + 2 lines).
 * Parent may re-render on every streaming token; the memoed figure remains skipped.
 */
export function AgentMapA11y(props: Props) {
  const { data, elRef } = props;
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) {
      return;
    }
    const situation = deriveUnitSituation(data);
    el.setAttribute("title", buildDetailTitle(data, situation));
    el.setAttribute("aria-label", agentAccessibilityLabel(data, situation, data.progressPercent));
  }, [data, elRef]);
  return null;
}
