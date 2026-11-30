import { describe, expect, it } from "vitest";

import {
  freshDeltaScratch,
  interceptDeltaToEvent,
  toolCallToEvent,
  usageToEvent,
} from "./sdkToAppServer.ts";

describe("interceptDeltaToEvent (@cursor/sdk → app-server shapes)", () => {
  it("maps text-delta to agentMessage delta", () => {
    const scratch = freshDeltaScratch();
    const r = interceptDeltaToEvent(
      "ws1",
      "thr1",
      scratch,
      { type: "text-delta", text: "hello" } as Parameters<typeof interceptDeltaToEvent>[3],
    );
    expect(
      (
        r as {
          event?: { message?: { method?: string; params?: { delta?: string } } };
        }
      ).event?.message?.method,
    ).toBe("text-delta");
    expect(
      (
        r as {
          event?: { message?: { method?: string; params?: { delta?: string } } };
        }
      ).event?.message?.params?.delta,
    ).toBe("hello");
  });

  it("keeps one assistant id and a different reasoning id across a turn", () => {
    const scratch = freshDeltaScratch();
    const first = interceptDeltaToEvent("ws", "th", scratch, {
      type: "text-delta",
      text: "a",
    } as Parameters<typeof interceptDeltaToEvent>[3]);
    const second = interceptDeltaToEvent("ws", "th", scratch, {
      type: "text-delta",
      text: "b",
    } as Parameters<typeof interceptDeltaToEvent>[3]);
    const thought = interceptDeltaToEvent("ws", "th", scratch, {
      type: "thinking-delta",
      text: "c",
    } as Parameters<typeof interceptDeltaToEvent>[3]);
    const messageId = (event: unknown) =>
      (event as { event?: { message?: { params?: { itemId?: string } } } }).event?.message?.params
        ?.itemId;
    expect(messageId(first)).toBe(messageId(second));
    expect(messageId(thought)).not.toBe(messageId(first));
    expect(messageId(thought)?.startsWith("think-")).toBe(true);
  });

  it("maps a running tool call and does not reuse the assistant id", () => {
    const started = toolCallToEvent("ws", "th", {
      call_id: "call-1",
      name: "shell",
      status: "running",
      args: { cmd: "ls" },
    });
    expect(
      (started as { event?: { message?: { method?: string } } }).event?.message?.method,
    ).toBe("tool-started");
    const nextTurn = freshDeltaScratch();
    const text = interceptDeltaToEvent("ws", "th", nextTurn, {
      type: "text-delta",
      text: "next",
    } as Parameters<typeof interceptDeltaToEvent>[3]);
    const later = interceptDeltaToEvent("ws", "th", freshDeltaScratch(), {
      type: "text-delta",
      text: "later",
    } as Parameters<typeof interceptDeltaToEvent>[3]);
    const itemId = (event: unknown) =>
      (event as { event?: { message?: { params?: { itemId?: string } } } }).event?.message?.params
        ?.itemId;
    expect(itemId(text)?.startsWith("msg-")).toBe(true);
    expect(itemId(later)).not.toBe(itemId(text));
  });

  it("maps SDK usage onto the thread token readout", () => {
    const event = usageToEvent("ws", "th", {
      inputTokens: 3,
      outputTokens: 4,
      cacheReadTokens: 1,
      cacheWriteTokens: 2,
      totalTokens: 10,
      reasoningTokens: 5,
    });
    const usage = (
      event as {
        event?: { message?: { params?: { tokenUsage?: { total?: { totalTokens?: number } } } } };
      }
    ).event?.message?.params?.tokenUsage;
    expect(usage?.total?.totalTokens).toBe(10);
  });
});
