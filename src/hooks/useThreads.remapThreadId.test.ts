import { describe, expect, it } from "vitest";

import type { ApprovalRequest } from "../types";
import {
  initialThreadStateForTests,
  threadReducerForTests,
  type ThreadStateForTests,
} from "./useThreads";

describe("threadReducer remapThreadId", () => {
  it("migrates approval params from fromThreadId to toThreadId for the same workspace", () => {
    const approval: ApprovalRequest = {
      workspace_id: "ws-1",
      request_id: 3,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "old-id", tool: "x" },
    };
    let state: ThreadStateForTests = {
      ...initialThreadStateForTests,
      approvals: [approval],
    };
    state = threadReducerForTests(state, {
      type: "remapThreadId",
      workspaceId: "ws-1",
      fromThreadId: "old-id",
      toThreadId: "canonical-id",
    });
    expect(state.approvals).toHaveLength(1);
    const p = state.approvals[0]!.params as Record<string, unknown>;
    expect(p.threadId).toBe("canonical-id");
    expect(p.thread_id).toBe("canonical-id");
  });

  it("does not change approvals for other workspaces or thread ids", () => {
    const a: ApprovalRequest = {
      workspace_id: "ws-2",
      request_id: 1,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "t-other" },
    };
    const b: ApprovalRequest = {
      workspace_id: "ws-1",
      request_id: 2,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "stays" },
    };
    let state: ThreadStateForTests = {
      ...initialThreadStateForTests,
      approvals: [a, b],
    };
    state = threadReducerForTests(state, {
      type: "remapThreadId",
      workspaceId: "ws-1",
      fromThreadId: "old-id",
      toThreadId: "canonical-id",
    });
    const other = state.approvals.find((r) => r.request_id === 1)!;
    const sameWs = state.approvals.find((r) => r.request_id === 2)!;
    expect((other.params as { threadId?: string }).threadId).toBe("t-other");
    expect((sameWs.params as { threadId?: string }).threadId).toBe("stays");
  });
});
