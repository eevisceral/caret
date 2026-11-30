import { describe, expect, it } from "vitest";

import { truncateToolText } from "../utils/threadItems.shared";
import {
  initialThreadStateForTests,
  threadReducerForTests,
  type ThreadStateForTests,
} from "./useThreads";

/** Matches `MAX_LARGE_TOOL_TEXT` in `threadItems.shared` (200_000) for `fileChange`. */
const LARGE_TOOL_CAP = 200_000;

describe("threadReducer appendToolOutput truncates large fileChange output", () => {
  it("caps cumulative output after repeated deltas using truncateToolText", () => {
    const threadId = "t1";
    const itemId = "tool-file-change";

    let state: ThreadStateForTests = threadReducerForTests(initialThreadStateForTests, {
      type: "upsertItem",
      threadId,
      item: {
        id: itemId,
        kind: "tool",
        toolType: "fileChange",
        title: "edit",
        detail: "",
        output: "",
      },
    });

    const d1 = "a".repeat(70_000);
    const d2 = "b".repeat(70_000);
    const d3 = "c".repeat(70_000);
    const combined = d1 + d2 + d3;
    expect(combined.length).toBeGreaterThan(LARGE_TOOL_CAP);

    state = threadReducerForTests(state, {
      type: "appendToolOutput",
      threadId,
      itemId,
      delta: d1,
    });
    state = threadReducerForTests(state, {
      type: "appendToolOutput",
      threadId,
      itemId,
      delta: d2,
    });
    state = threadReducerForTests(state, {
      type: "appendToolOutput",
      threadId,
      itemId,
      delta: d3,
    });

    const tool = state.itemsByThread[threadId]?.find((entry) => entry.id === itemId);
    expect(tool?.kind).toBe("tool");
    if (!tool || tool.kind !== "tool") {
      throw new Error("expected tool item");
    }

    const expected = truncateToolText("fileChange", combined);
    expect(tool.output).toBe(expected);
    expect(tool.output?.endsWith("...")).toBe(true);
    expect(tool.output?.length).toBe(LARGE_TOOL_CAP);
  });
});
