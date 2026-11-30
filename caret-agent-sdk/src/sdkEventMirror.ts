/**
 * Maps @cursor/sdk stream events into Caret app-server-notification shapes consumed by
 * useAppServerEvents / useThreads (formerly Cursor CLI stream-json → same methods).
 */


import type { InteractionUpdate } from "@cursor/sdk";

/** stderr bridge (Rust maps to cursor/stderr method). */
export function caretStderrLine(workspaceId: string, text: string): Record<string, unknown> {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "stderr",
        params: {
          workspaceId,
          chunk: text,
        },
      },
    },
  };
}

/** cursor/connected on successful agent attach/create. */
export function caretConnected(workspaceId: string, threadId: string, model?: unknown): Record<string, unknown> {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "connected",
        params: {
          workspaceId,
          threadId,
          sessionId: threadId,
          model: model ?? null,
        },
      },
    },
  };
}

export function caretThreadRemap(
  workspaceId: string,
  fromThreadId: string,
  toThreadId: string,
): Record<string, unknown> {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "thread-remap",
        params: {
          workspaceId,
          fromThreadId,
          toThreadId,
        },
      },
    },
  };
}

let nextItem = 1n;

function nextItemId(prefix: string): string {
  const n = nextItem;
  nextItem += 1n;
  return `${prefix}-${n}`;
}

export type DeltaScratch = {
  assistantId: string | null;
  reasoningId: string | null;
};

export function freshDeltaScratch(): DeltaScratch {
  return { assistantId: null, reasoningId: null };
}

export function emitAssistantDelta(workspaceId: string, threadId: string, itemId: string, delta: string) {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "text-delta",
        params: { threadId, itemId, delta },
      },
    },
  };
}

export function emitTurnCompleted(workspaceId: string, threadId: string, turnId: string | null, durationMs?: number) {
  const params: Record<string, unknown> = {
    threadId,
    turnId,
  };
  if (durationMs !== undefined) {
    params.duration = durationMs;
  }
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "turn-completed",
        params,
      },
    },
  };
}

export function interceptDeltaToEvent(
  workspaceId: string,
  threadId: string,
  scratch: DeltaScratch,
  update: InteractionUpdate,
): Record<string, unknown> | undefined {
  if (update.type === "text-delta") {
    if (!scratch.assistantId) {
      scratch.assistantId = nextItemId("msg");
    }
    return emitAssistantDelta(workspaceId, threadId, scratch.assistantId, update.text);
  }
  if (update.type === "thinking-delta") {
    if (!scratch.reasoningId) {
      scratch.reasoningId = nextItemId("think");
    }
    return {
      event: {
        workspace_id: workspaceId,
        message: {
          method: "thinking-delta",
          params: {
            threadId,
            itemId: scratch.reasoningId,
            delta: update.text,
          },
        },
      },
    };
  }
  return undefined;
}

type ToolCallUpdate = {
  call_id?: string;
  name?: string;
  status?: string;
  args?: unknown;
  result?: unknown;
};

function preview(value: unknown): string {
  if (value == null) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 500 ? text.slice(0, 500) : text;
}

type SdkUsage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
};

function usageBreakdown(usage: SdkUsage) {
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const cachedInputTokens = (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  const reasoningOutputTokens = usage.reasoningTokens ?? 0;
  const totalTokens =
    usage.totalTokens ?? inputTokens + outputTokens + cachedInputTokens + reasoningOutputTokens;
  return {
    totalTokens,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
  };
}

/** Map an SDK `usage` stream message onto the thread token readout. */
export function usageToEvent(
  workspaceId: string,
  threadId: string,
  usage: SdkUsage,
): Record<string, unknown> {
  const breakdown = usageBreakdown(usage);
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: "thread/tokenUsage/updated",
        params: {
          threadId,
          tokenUsage: {
            total: breakdown,
            last: breakdown,
            modelContextWindow: null,
          },
        },
      },
    },
  };
}

/** Map an SDK `tool_call` stream message onto the transcript tool events. */
export function toolCallToEvent(
  workspaceId: string,
  threadId: string,
  update: ToolCallUpdate,
): Record<string, unknown> | undefined {
  const itemId = update.call_id?.trim() ?? "";
  const name = update.name?.trim() ?? "";
  if (!itemId || !name) return undefined;
  const status = update.status;
  if (status === "running") {
    return {
      event: {
        workspace_id: workspaceId,
        message: {
          method: "tool-started",
          params: {
            threadId,
            itemId,
            toolType: "function",
            name,
            argumentsPreview: preview(update.args),
          },
        },
      },
    };
  }
  if (status === "completed" || status === "error") {
    const params: Record<string, unknown> = { threadId, itemId, name };
    if (status === "error") {
      params.error = preview(update.result) || "tool error";
    } else {
      params.resultPreview = preview(update.result);
    }
    return {
      event: {
        workspace_id: workspaceId,
        message: { method: "tool-completed", params },
      },
    };
  }
  return undefined;
}
