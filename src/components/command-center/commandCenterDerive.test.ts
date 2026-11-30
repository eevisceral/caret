import { describe, expect, it } from "vitest";
import type { ApprovalRequest, ThreadSummary } from "../../types";
import type { AgentUnitNodeData, EventLogEntry } from "./commandCenterTypes";
import {
  UNIT_STALE_ACTIVITY_MS,
  approvalThreadId,
  deriveUnitSituation,
  deriveWorkspaceZoneSituationFromThreads,
  minimapClassNameForSituation,
  planStepProgressLabel,
  buildCommandCenterTriageRow,
  deriveCommandCenterTriagePhase,
  recentCommandCenterTriageRows,
  recentEventLogEntries,
  resolveCommandApprovalTarget,
  resolvePrimaryApproval,
  threadSurfaceSignature,
} from "./commandCenterDerive";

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

describe("deriveUnitSituation", () => {
  it("prefers offline over attention and error", () => {
    expect(
      deriveUnitSituation(
        baseData({
          workspaceConnected: false,
          hasApprovalPending: true,
          transcriptLastItemFailed: true,
        }),
      ),
    ).toBe("offline");
  });

  it("prefers attention over error when approval is pending", () => {
    expect(
      deriveUnitSituation(
        baseData({
          hasApprovalPending: true,
          transcriptLastItemFailed: true,
        }),
      ),
    ).toBe("attention");
  });

  it("prefers error over busy when the last transcript item is a failed tool", () => {
    expect(
      deriveUnitSituation(
        baseData({
          isProcessing: true,
          transcriptLastItemFailed: true,
        }),
      ),
    ).toBe("error");
  });

  it("prefers busy over review", () => {
    expect(
      deriveUnitSituation(
        baseData({
          isProcessing: true,
          isReviewing: true,
        }),
      ),
    ).toBe("busy");
  });

  it("returns busy when tools are in flight and not in review", () => {
    expect(
      deriveUnitSituation(
        baseData({
          activeToolCount: 2,
          isReviewing: false,
        }),
      ),
    ).toBe("busy");
  });

  it("prefers review over busy when only tools are in flight during review", () => {
    expect(
      deriveUnitSituation(
        baseData({
          activeToolCount: 2,
          isReviewing: true,
          isProcessing: false,
        }),
      ),
    ).toBe("review");
  });

  it("prefers review over unread", () => {
    expect(
      deriveUnitSituation(
        baseData({
          isReviewing: true,
          hasUnread: true,
        }),
      ),
    ).toBe("review");
  });

  it("prefers unread over stale", () => {
    const nowMs = 2_000_000_000_000;
    expect(
      deriveUnitSituation(
        baseData({
          hasUnread: true,
          lastActivityMs: nowMs - UNIT_STALE_ACTIVITY_MS - 60_000,
        }),
        { nowMs },
      ),
    ).toBe("unread");
  });

  it("returns stale when connected, quiet, and last activity exceeds threshold", () => {
    const nowMs = 2_000_000_000_000;
    expect(
      deriveUnitSituation(
        baseData({
          lastActivityMs: nowMs - UNIT_STALE_ACTIVITY_MS - 1,
        }),
        { nowMs },
      ),
    ).toBe("stale");
  });

  it("returns idle when under stale threshold", () => {
    const nowMs = 2_000_000_000_000;
    expect(
      deriveUnitSituation(
        baseData({
          lastActivityMs: nowMs - UNIT_STALE_ACTIVITY_MS + 60_000,
        }),
        { nowMs },
      ),
    ).toBe("idle");
  });

  it("treats transcript failure (e.g. diff failed at build) as error", () => {
    expect(deriveUnitSituation(baseData({ transcriptLastItemFailed: true }))).toBe("error");
  });
});

describe("deriveWorkspaceZoneSituationFromThreads", () => {
  it("returns offline when workspace is disconnected regardless of thread situations", () => {
    expect(deriveWorkspaceZoneSituationFromThreads(false, ["busy", "attention"])).toBe(
      "offline",
    );
  });

  it("returns idle when connected and there are no threads", () => {
    expect(deriveWorkspaceZoneSituationFromThreads(true, [])).toBe("idle");
  });

  it("picks highest-urgency thread situation (attention beats error in this ordering)", () => {
    expect(
      deriveWorkspaceZoneSituationFromThreads(true, ["idle", "error", "attention", "busy"]),
    ).toBe("attention");
  });

  it("uses error when no attention in the set", () => {
    expect(deriveWorkspaceZoneSituationFromThreads(true, ["busy", "idle", "error"])).toBe(
      "error",
    );
  });

  it("uses busy when no attention or error", () => {
    expect(deriveWorkspaceZoneSituationFromThreads(true, ["idle", "busy", "stale"])).toBe(
      "busy",
    );
  });
});

describe("minimapClassNameForSituation", () => {
  it("uses solid error class without alert blink; stale has muted class", () => {
    expect(minimapClassNameForSituation("error")).toBe("cc-minimap-node--error");
    expect(minimapClassNameForSituation("attention")).toBe("cc-minimap-node--alert");
    expect(minimapClassNameForSituation("stale")).toBe("cc-minimap-node--stale");
  });
});

function approval(
  workspaceId: string,
  threadId: string,
  requestId: string | number = "r1",
): ApprovalRequest {
  return {
    workspace_id: workspaceId,
    request_id: requestId,
    method: "test",
    params: { threadId },
  };
}

describe("approval queue targeting", () => {
  it("resolvePrimaryApproval returns null when empty, else first item", () => {
    expect(resolvePrimaryApproval([])).toBeNull();
    const a = approval("w1", "t1", 1);
    const b = approval("w1", "t2", 2);
    expect(resolvePrimaryApproval([a, b])).toBe(a);
  });

  it("approvalThreadId reads camelCase or snake_case", () => {
    expect(
      approvalThreadId({
        workspace_id: "w",
        request_id: 1,
        method: "m",
        params: { threadId: "x" },
      }),
    ).toBe("x");
    expect(
      approvalThreadId({
        workspace_id: "w",
        request_id: 1,
        method: "m",
        params: { thread_id: "y" },
      }),
    ).toBe("y");
    expect(
      approvalThreadId({
        workspace_id: "w",
        request_id: 1,
        method: "m",
        params: {},
      }),
    ).toBeNull();
  });

  it("resolveCommandApprovalTarget uses selection match when present", () => {
    const first = approval("w1", "t1", 1);
    const second = approval("w1", "t2", 2);
    expect(
      resolveCommandApprovalTarget({
        approvals: [first, second],
        selectedWorkspaceId: "w1",
        selectedThreadId: "t2",
      }),
    ).toBe(second);
  });

  it("resolveCommandApprovalTarget falls back to primary when selection has no approval", () => {
    const first = approval("w1", "t1", 1);
    const second = approval("w1", "t2", 2);
    expect(
      resolveCommandApprovalTarget({
        approvals: [first, second],
        selectedWorkspaceId: "w1",
        selectedThreadId: "t9",
      }),
    ).toBe(first);
  });

  it("resolveCommandApprovalTarget uses primary when selection is empty", () => {
    const first = approval("w1", "t1", 1);
    expect(
      resolveCommandApprovalTarget({
        approvals: [first],
        selectedWorkspaceId: null,
        selectedThreadId: null,
      }),
    ).toBe(first);
  });
});

describe("planStepProgressLabel", () => {
  it("returns null without steps", () => {
    expect(planStepProgressLabel(null)).toBeNull();
    expect(planStepProgressLabel({ turnId: "1", explanation: null, steps: [] })).toBeNull();
  });

  it("prefers inProgress step index", () => {
    expect(
      planStepProgressLabel({
        turnId: "1",
        explanation: null,
        steps: [
          { step: "a", status: "completed" },
          { step: "b", status: "inProgress" },
          { step: "c", status: "pending" },
        ],
      }),
    ).toBe("Step 2 of 3");
  });

  it("uses first pending when none in progress", () => {
    expect(
      planStepProgressLabel({
        turnId: "1",
        explanation: null,
        steps: [
          { step: "a", status: "completed" },
          { step: "b", status: "pending" },
        ],
      }),
    ).toBe("Step 2 of 2");
  });

  it("uses last step index when all completed", () => {
    expect(
      planStepProgressLabel({
        turnId: "1",
        explanation: null,
        steps: [
          { step: "a", status: "completed" },
          { step: "b", status: "completed" },
        ],
      }),
    ).toBe("Step 2 of 2");
  });
});

describe("recentEventLogEntries", () => {
  it("keeps only entries from the last 15 seconds", () => {
    const nowMs = 2_000_000_000_000;
    const entries: EventLogEntry[] = [
      {
        id: "new",
        ts: nowMs - 5_000,
        workspaceId: "w1",
        workspaceLabel: "WS",
        threadId: "t1",
        threadLabel: "Agent",
        message: "new",
        severity: "info",
      },
      {
        id: "old",
        ts: nowMs - 20_000,
        workspaceId: "w1",
        workspaceLabel: "WS",
        threadId: "t2",
        threadLabel: "Agent",
        message: "old",
        severity: "warn",
      },
    ];
    expect(recentEventLogEntries(entries, { nowMs }).map((entry) => entry.id)).toEqual([
      "new",
    ]);
  });

  it("caps overlay rows to 5 newest entries", () => {
    const nowMs = 2_000_000_000_000;
    const entries = Array.from({ length: 8 }, (_, index) => ({
      id: `e${index}`,
      ts: nowMs - index * 1_000,
      workspaceId: "w1",
      workspaceLabel: "WS",
      threadId: `t${index}`,
      threadLabel: "Agent",
      message: `m${index}`,
      severity: "info" as const,
    }));
    expect(recentEventLogEntries(entries, { nowMs }).map((entry) => entry.id)).toEqual([
      "e0",
      "e1",
      "e2",
      "e3",
      "e4",
    ]);
  });
});

describe("deriveCommandCenterTriagePhase", () => {
  it("returns waiting when approval is pending", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: true,
        hasApprovalPending: true,
        isReviewing: false,
        isProcessing: false,
        activeToolCount: 0,
      }),
    ).toBe("waiting");
  });

  it("returns waiting when reviewing", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: true,
        hasApprovalPending: false,
        isReviewing: true,
        isProcessing: false,
        activeToolCount: 0,
      }),
    ).toBe("waiting");
  });

  it("returns active when processing", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: true,
        hasApprovalPending: false,
        isReviewing: false,
        isProcessing: true,
        activeToolCount: 0,
      }),
    ).toBe("active");
  });

  it("returns active when tools are in flight", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: true,
        hasApprovalPending: false,
        isReviewing: false,
        isProcessing: false,
        activeToolCount: 1,
      }),
    ).toBe("active");
  });

  it("returns completed when idle on a connected workspace", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: true,
        hasApprovalPending: false,
        isReviewing: false,
        isProcessing: false,
        activeToolCount: 0,
      }),
    ).toBe("completed");
  });

  it("returns completed when offline (lumped with done-for-now)", () => {
    expect(
      deriveCommandCenterTriagePhase({
        workspaceConnected: false,
        hasApprovalPending: true,
        isReviewing: true,
        isProcessing: true,
        activeToolCount: 2,
      }),
    ).toBe("completed");
  });
});

describe("buildCommandCenterTriageRow", () => {
  const baseThread = (): ThreadSummary => ({
    id: "t1",
    name: "Agent A",
    updatedAt: 1_700_000_000_000,
  });

  it("sets phase waiting when an approval targets the thread", () => {
    const approvals: ApprovalRequest[] = [
      {
        workspace_id: "w1",
        request_id: 1,
        method: "m",
        params: { threadId: "t1" },
      },
    ];
    const row = buildCommandCenterTriageRow(
      baseThread(),
      [{ id: "1", kind: "message", role: "user", text: "hi" }],
      "w1",
      "WS",
      true,
      { isProcessing: false, isReviewing: false, hasUnread: false },
      approvals,
    );
    expect(row.phase).toBe("waiting");
  });

  it("sets hasError when last item is a failed tool", () => {
    const row = buildCommandCenterTriageRow(
      baseThread(),
      [
        {
          id: "x",
          kind: "tool",
          toolType: "run",
          title: "cmd",
          detail: "",
          status: "failed",
        },
      ],
      "w1",
      "WS",
      true,
      { isProcessing: false, isReviewing: false, hasUnread: false },
      [],
    );
    expect(row.hasError).toBe(true);
    /* Trailing failed tool still counts as in-flight tool stack → active. */
    expect(row.phase).toBe("active");
  });
});

describe("recentCommandCenterTriageRows", () => {
  it("prefers waiting over active when timestamps are equal age", () => {
    const nowMs = 2_000_000_000_000;
    const rows = [
      {
        id: "a",
        ts: nowMs - 1_000,
        workspaceId: "w1",
        workspaceLabel: "WS",
        threadId: "t1",
        threadLabel: "T1",
        phase: "active" as const,
        previewMessage: "run",
        hasError: false,
        workspaceConnected: true,
      },
      {
        id: "b",
        ts: nowMs - 1_000,
        workspaceId: "w1",
        workspaceLabel: "WS",
        threadId: "t2",
        threadLabel: "T2",
        phase: "waiting" as const,
        previewMessage: "ok",
        hasError: false,
        workspaceConnected: true,
      },
    ];
    expect(recentCommandCenterTriageRows(rows, { nowMs }).map((r) => r.id)).toEqual(["b", "a"]);
  });
});

describe("threadSurfaceSignature", () => {
  it("stays the same once the preview cap is full", () => {
    const base = "word ".repeat(40);
    const shorter = [
      { id: "m1", kind: "message" as const, role: "assistant" as const, text: base },
    ];
    const longer = [
      { id: "m1", kind: "message" as const, role: "assistant" as const, text: `${base}more tokens` },
    ];
    expect(threadSurfaceSignature(longer)).toBe(threadSurfaceSignature(shorter));
  });
});
