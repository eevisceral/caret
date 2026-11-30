import { describe, expect, it } from "vitest";
import type { AgentUnitNodeData } from "./commandCenterTypes";
import {
  MAP_AGENT_HIDE_AFTER_MS,
  MAP_AGENT_SKULL_AFTER_MS,
  agentUnitIsQuietForSkull,
  mapFigureModeForAgent,
  persistedAgentInactiveMs,
  shouldHidePersistedAgentOnMap,
  shouldUseSkullFigure,
} from "./mapAgentFigureMode";

function baseData(over: Partial<AgentUnitNodeData> = {}): AgentUnitNodeData {
  return {
    threadId: "t1",
    workspaceId: "w1",
    workspaceName: "WS",
    name: "Unit A",
    islandSeed: 42,
    mapDecorSeed: 0,
    zoneOrigin: { x: 0, y: 0 },
    startCell: { tx: 2, ty: 2 },
    pirateAnchoredToLand: true,
    isProcessing: false,
    isReviewing: false,
    hasUnread: false,
    hasApprovalPending: false,
    modelBadge: "mdl",
    activeToolCount: 0,
    progressPercent: null,
    planStepLabel: null,
    lastMessagePreview: "—",
    lastActivityMs: 1_700_000_000_000,
    tokenTotal: null,
    workspaceConnected: true,
    transcriptLastItemFailed: false,
    isKeyboardCommandTarget: false,
    mapFigureMode: "full",
    pirateMapIdleGid: 126,
    ...over,
  };
}

describe("mapAgentFigureMode", () => {
  const now = 1_800_000_000_000;

  it("agentUnitIsQuietForSkull is false when busy, approval, error tail, or review", () => {
    expect(agentUnitIsQuietForSkull(baseData())).toBe(true);
    expect(agentUnitIsQuietForSkull(baseData({ isProcessing: true }))).toBe(false);
    expect(agentUnitIsQuietForSkull(baseData({ activeToolCount: 1 }))).toBe(false);
    expect(agentUnitIsQuietForSkull(baseData({ hasApprovalPending: true }))).toBe(false);
    expect(agentUnitIsQuietForSkull(baseData({ transcriptLastItemFailed: true }))).toBe(false);
    expect(agentUnitIsQuietForSkull(baseData({ isReviewing: true }))).toBe(false);
  });

  it("shouldUseSkullFigure only for persisted pin, quiet, inactive in [1h, 2h)", () => {
    const fresh = baseData({ lastActivityMs: now - MAP_AGENT_SKULL_AFTER_MS + 60_000 });
    expect(shouldUseSkullFigure(fresh, true, now)).toBe(false);
    expect(shouldUseSkullFigure(fresh, false, now)).toBe(false);

    const skull = baseData({ lastActivityMs: now - MAP_AGENT_SKULL_AFTER_MS - 60_000 });
    expect(shouldUseSkullFigure(skull, true, now)).toBe(true);
    expect(shouldUseSkullFigure(skull, false, now)).toBe(false);

    const hiddenWindow = baseData({ lastActivityMs: now - MAP_AGENT_HIDE_AFTER_MS });
    expect(shouldUseSkullFigure(hiddenWindow, true, now)).toBe(false);

    const busySkullAge = baseData({
      lastActivityMs: now - MAP_AGENT_SKULL_AFTER_MS - 60_000,
      isProcessing: true,
    });
    expect(shouldUseSkullFigure(busySkullAge, true, now)).toBe(false);
  });

  it("shouldHidePersistedAgentOnMap only when pinned, quiet, inactive >= 2h", () => {
    const atHide = baseData({ lastActivityMs: now - MAP_AGENT_HIDE_AFTER_MS });
    expect(shouldHidePersistedAgentOnMap(atHide, true, now)).toBe(true);
    expect(shouldHidePersistedAgentOnMap(atHide, false, now)).toBe(false);

    const justSkull = baseData({ lastActivityMs: now - MAP_AGENT_HIDE_AFTER_MS + 60_000 });
    expect(shouldHidePersistedAgentOnMap(justSkull, true, now)).toBe(false);

    const busyHiddenAge = baseData({
      lastActivityMs: now - MAP_AGENT_HIDE_AFTER_MS - 60_000,
      isProcessing: true,
    });
    expect(shouldHidePersistedAgentOnMap(busyHiddenAge, true, now)).toBe(false);
  });

  it("mapFigureModeForAgent returns skull in skull window", () => {
    const d = baseData({ lastActivityMs: now - MAP_AGENT_SKULL_AFTER_MS - 1 });
    expect(mapFigureModeForAgent(d, true, now)).toBe("skull");
    expect(mapFigureModeForAgent(d, false, now)).toBe("full");
  });

  it("persistedAgentInactiveMs uses lastActivityMs", () => {
    expect(persistedAgentInactiveMs(baseData({ lastActivityMs: now - 1234 }), now)).toBe(1234);
  });
});
