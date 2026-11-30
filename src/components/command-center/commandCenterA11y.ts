import type { UnitSituation } from "./commandCenterTypes";

/** Plain-language status for aria-labels; visible HUD keeps tactical chips (PING, BUSY, READY, …). */
export const UNIT_SITUATION_ARIA: Record<UnitSituation, string> = {
  offline: "Offline",
  attention: "Needs attention",
  error: "Error",
  busy: "Busy",
  review: "In review",
  unread: "Unread",
  stale: "Stale",
  idle: "Ready",
};

/** Short tactical label — map cards, deck HUD (must match AgentUnitNode). */
export const UNIT_SITUATION_TACTICAL_LABEL: Record<UnitSituation, string> = {
  offline: "OUT",
  attention: "PING",
  error: "ERR",
  busy: "BUSY",
  review: "SIGN",
  unread: "NEW",
  stale: "STALE",
  idle: "READY",
};

export function unitSituationAria(situation: UnitSituation): string {
  return UNIT_SITUATION_ARIA[situation];
}
