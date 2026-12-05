import { describe, expect, it } from "vitest";
import { initialThreadStateForTests, threadReducerForTests as reduce } from "./useThreads";

describe("run lifecycle", () => {
  const active = reduce(initialThreadStateForTests, {
    type: "setActiveTurnId",
    threadId: "thread",
    turnId: "current",
  });

  it("ignores a terminal event from an older run on the same thread", () => {
    expect(reduce(active, {
      type: "finishTurn",
      threadId: "thread",
      turnId: "old",
      outcome: "cancelled",
    })).toBe(active);
  });

  it("keeps the run active through intermediate message completion", () => {
    expect(reduce(active, {
      type: "markProcessing",
      threadId: "thread",
      isProcessing: false,
    })).toBe(active);
  });

  it("keeps the run active after a Stop request and settles only on the terminal event", () => {
    const requested = reduce(active, {
      type: "setStopRequested",
      threadId: "thread",
      turnId: "current",
      requested: true,
    });
    expect(requested.threadStatusById.thread).toMatchObject({
      isProcessing: true,
      stopRequested: true,
    });
    const canceled = reduce(requested, {
      type: "finishTurn",
      threadId: "thread",
      turnId: "current",
      outcome: "cancelled",
    });
    expect(canceled.threadStatusById.thread).toEqual({
      isProcessing: false,
      hasUnread: false,
      isReviewing: false,
      outcome: "cancelled",
    });
  });

  it("marks active outcomes unknown on runtime loss", () => {
    const disconnected = reduce(active, { type: "runtimeDisconnected" });
    expect(disconnected.threadStatusById.thread).toMatchObject({
      isProcessing: false,
      outcome: "unknown",
    });
    expect(disconnected.activeTurnIdByThread.thread).toBeNull();
  });
});

it("preserves live transcript items when saved history arrives late", () => {
  const start = reduce(initialThreadStateForTests, {
    type: "addUserMessage",
    threadId: "thread",
    text: "live message",
  });
  const restored = reduce(start, {
    type: "setThreadItems",
    threadId: "thread",
    items: [{ id: "saved", kind: "message", role: "user", text: "saved message" }],
    ifEmpty: true,
  });
  expect(restored).toBe(start);
});
