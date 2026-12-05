import { describe, expect, it } from "vitest";
import { deriveMission } from "./missionModel";
import type { Assignment, StrategySnapshot, WorkItemDetails } from "../../services/tauri";

const emptySnapshot: StrategySnapshot = {
  generatedAtMs: 0,
  goals: [],
  departments: [],
  recentEvents: [],
  progression: { rank: "Deckhand", nextRank: null, nextRequirement: null, evidence: {} },
  unknownNotes: [],
};

function input(overrides: Partial<Parameters<typeof deriveMission>[0]>) {
  return {
    workspaceCount: 0,
    threadCount: 0,
    workItems: [] as WorkItemDetails[],
    hasDecision: false,
    snapshot: emptySnapshot,
    assignments: [] as Assignment[],
    dismissed: false,
    ...overrides,
  };
}

describe("deriveMission", () => {
  it("starts on add-a-workspace for a fresh profile and is visible", () => {
    const view = deriveMission(input({}));
    expect(view.visible).toBe(true);
    expect(view.current?.id).toBe("workspace");
    expect(view.completedCount).toBe(0);
  });

  it("advances on real state: workspace then agent then decision surface", () => {
    const afterWorkspace = deriveMission(input({ workspaceCount: 1 }));
    expect(afterWorkspace.current?.id).toBe("agent");
    const afterAgent = deriveMission(input({ workspaceCount: 1, threadCount: 2 }));
    expect(afterAgent.current?.id).toBe("decision-surface");
    const workItems = [
      { threadId: "t1", title: "", owner: "", acceptance: "" },
    ] as unknown as WorkItemDetails[];
    const afterEditor = deriveMission(input({ workspaceCount: 1, threadCount: 1, workItems }));
    expect(afterEditor.current?.id).toBe("decision");
  });

  it("teaches the goal step until a goal actually carries evidence", () => {
    const evidenceNoGoal = {
      ...emptySnapshot,
      progression: { rank: "Quartermaster", nextRank: null, nextRequirement: null, evidence: { candidates_accepted: 1 } },
    };
    const candidate = {
      base: "a", commit: "b", acceptance: "CI",
      decision: { accepted: true, reviewer: "Maintainer", rationale: "ok" },
    };
    const atGoal = deriveMission(
      input({
        workspaceCount: 1,
        threadCount: 1,
        workItems: [
          {
            threadId: "t1", title: "", owner: "", acceptance: "",
            candidates: [candidate],
          },
        ] as unknown as WorkItemDetails[],
        hasDecision: true,
        snapshot: evidenceNoGoal,
      }),
    );
    expect(atGoal.current?.id).toBe("goal");
    const withLinkedGoal = {
      ...evidenceNoGoal,
      goals: [
        {
          goal: {
            id: "g1", revision: 1, title: "Ship", owner: "o", outcome: "CI",
            workspaceId: "w1", minAccepted: 1, budgetTokens: null,
            status: "active", createdAtMs: 0, updatedAtMs: 0,
          },
          shipped: 1,
          declined: 0,
          tokens: null,
          stuck: [],
          linkedWorkItems: 1,
        },
      ],
    } as unknown as StrategySnapshot;
    const finished = deriveMission(
      input({
        workspaceCount: 1,
        threadCount: 1,
        workItems: [
          {
            threadId: "t1", title: "", owner: "", acceptance: "",
            candidates: [candidate],
          },
        ] as unknown as WorkItemDetails[],
        hasDecision: true,
        snapshot: withLinkedGoal,
      }),
    );
    expect(finished.visible).toBe(false);
    expect(finished.finished).toBe(true);
    const dismissed = deriveMission(input({ workspaceCount: 1, dismissed: true }));
    expect(dismissed.visible).toBe(false);
  });
});
