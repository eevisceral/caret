import { describe, expect, it } from "vitest";

import {
  initialThreadStateForTests,
  threadReducerForTests,
  type ThreadStateForTests,
} from "./useThreads";

describe("threadReducer setThreads", () => {
  it("merges local-only active threads not yet returned by agent ls", () => {
    const ws = "ws1";
    const localId = "t-new";
    let state: ThreadStateForTests = threadReducerForTests(initialThreadStateForTests, {
      type: "ensureThread",
      workspaceId: ws,
      threadId: localId,
      workspaceName: "",
    });
    state = threadReducerForTests(state, {
      type: "setActiveThreadId",
      workspaceId: ws,
      threadId: localId,
    });
    const remoteOnly = {
      id: "t-remote",
      name: "Other",
      updatedAt: 99_999,
    };
    state = threadReducerForTests(state, {
      type: "setThreads",
      workspaceId: ws,
      threads: [remoteOnly],
    });
    const threads = state.threadsByWorkspace[ws] ?? [];
    expect(threads.map((t) => t.id).sort()).toEqual([localId, "t-remote"].sort());
  });

  it("merges local-only threads that already have items even when inactive", () => {
    const ws = "ws1";
    const localId = "t-sent";
    let state: ThreadStateForTests = threadReducerForTests(initialThreadStateForTests, {
      type: "ensureThread",
      workspaceId: ws,
      threadId: localId,
      workspaceName: "",
    });
    state = threadReducerForTests(state, {
      type: "addUserMessage",
      threadId: localId,
      text: "hi",
    });
    state = threadReducerForTests(state, {
      type: "setActiveThreadId",
      workspaceId: ws,
      threadId: null,
    });
    state = threadReducerForTests(state, {
      type: "setThreads",
      workspaceId: ws,
      threads: [],
    });
    const threads = state.threadsByWorkspace[ws] ?? [];
    expect(threads.map((t) => t.id)).toEqual([localId]);
  });
});
