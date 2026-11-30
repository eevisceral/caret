import { describe, expect, it } from "vitest";

import {
  initialThreadStateForTests,
  threadReducerForTests,
  type ThreadStateForTests,
} from "./useThreads";

describe("useThreads turn diff + plan clear", () => {
  it("setTurnDiff stores diff text for a thread", () => {
    let state: ThreadStateForTests = initialThreadStateForTests;
    state = threadReducerForTests(state, {
      type: "setTurnDiff",
      threadId: "t1",
      diff: "diff --git a/foo b/foo",
    });
    expect(state.turnDiffByThread.t1).toBe("diff --git a/foo b/foo");
  });

  it("clearThreadPlan clears plan and removes turn diff for that thread", () => {
    let state: ThreadStateForTests = threadReducerForTests(initialThreadStateForTests, {
      type: "setThreadPlan",
      threadId: "t1",
      plan: { turnId: "x", explanation: null, steps: [{ step: "a", status: "pending" }] },
    });
    state = threadReducerForTests(state, {
      type: "setTurnDiff",
      threadId: "t1",
      diff: "patch",
    });
    state = threadReducerForTests(state, { type: "clearThreadPlan", threadId: "t1" });
    expect(state.planByThread.t1).toBeNull();
    expect(state.turnDiffByThread.t1).toBeUndefined();
  });

  it("removeThread drops turn diff for removed thread", () => {
    let state: ThreadStateForTests = threadReducerForTests(initialThreadStateForTests, {
      type: "setThreads",
      workspaceId: "ws1",
      threads: [
        {
          id: "t1",
          name: "A",
          updatedAt: 1,
        },
      ],
    });
    state = threadReducerForTests(state, {
      type: "setTurnDiff",
      threadId: "t1",
      diff: "x",
    });
    state = threadReducerForTests(state, {
      type: "removeThread",
      workspaceId: "ws1",
      threadId: "t1",
    });
    expect(state.turnDiffByThread.t1).toBeUndefined();
  });
});
