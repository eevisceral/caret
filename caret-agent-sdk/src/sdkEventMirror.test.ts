import { describe, expect, test } from "bun:test";
import {
  freshDeltaScratch,
  interceptDeltaToEvent,
} from "./sdkEventMirror.ts";

function methodOf(event: Record<string, unknown> | undefined): string {
  const message = (event?.event as { message?: { method?: string } } | undefined)?.message;
  return message?.method ?? "";
}

describe("interceptDeltaToEvent", () => {
  test("maps a shell tool start, its output, and a failed completion", () => {
    const scratch = freshDeltaScratch();
    const started = interceptDeltaToEvent("ws", "th", scratch, {
      type: "tool-call-started",
      callId: "call-1",
      modelCallId: "m1",
      toolCall: { type: "shell", args: { command: "ls" } },
    });
    const output = interceptDeltaToEvent("ws", "th", scratch, {
      type: "shell-tool-call-delta",
      callId: "call-1",
      modelCallId: "m1",
      stream: "stdout",
      content: "README\n",
    });
    const failed = interceptDeltaToEvent("ws", "th", scratch, {
      type: "tool-call-completed",
      callId: "call-1",
      modelCallId: "m1",
      toolCall: {
        type: "shell",
        args: { command: "ls" },
        result: { status: "error", error: { message: "denied" } },
      },
    });
    expect(methodOf(started)).toBe("tool-started");
    expect(methodOf(output)).toBe("item/commandExecution/outputDelta");
    expect(methodOf(failed)).toBe("tool-completed");
    const failedParams = (
      failed?.event as { message: { params: { error?: string } } }
    ).message.params;
    expect(failedParams.error).toContain("denied");
  });

  test("maps turn usage and ignores an empty text delta", () => {
    const scratch = freshDeltaScratch();
    expect(
      interceptDeltaToEvent("ws", "th", scratch, { type: "text-delta", text: "" }),
    ).toBeUndefined();
    const usage = interceptDeltaToEvent("ws", "th", scratch, {
      type: "turn-ended",
      usage: { inputTokens: 3, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    expect(methodOf(usage)).toBe("thread/tokenUsage/updated");
    expect(scratch.sawTextDelta).toBe(false);
  });
});
