/**
 * Maps @cursor/sdk stream events into Caret app-server-notification shapes consumed by
 * useAppServerEvents / useThreads (formerly Cursor CLI stream-json → same methods).
 */


import type { InteractionUpdate } from "@cursor/sdk";

/** Methods this sidecar emits. The thread hook matches these strings. */
export const sidecarEvent = {
  stderr: "stderr",
  connected: "connected",
  threadRemap: "thread-remap",
  textDelta: "text-delta",
  turnStarted: "turn-started",
  turnCompleted: "turn-completed",
  thinkingDelta: "thinking-delta",
  commandOutput: "item/commandExecution/outputDelta",
  tokenUsage: "thread/tokenUsage/updated",
  toolStarted: "tool-started",
  toolCompleted: "tool-completed",
} as const;

/** stderr bridge (Rust maps to cursor/stderr method). */
export function caretStderrLine(workspaceId: string, text: string): Record<string, unknown> {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: sidecarEvent.stderr,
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
        method: sidecarEvent.connected,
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
        method: sidecarEvent.threadRemap,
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
  sawTextDelta: boolean;
  sawThinkingDelta: boolean;
};

export function freshDeltaScratch(): DeltaScratch {
  return {
    assistantId: null,
    reasoningId: null,
    sawTextDelta: false,
    sawThinkingDelta: false,
  };
}

export function emitAssistantDelta(workspaceId: string, threadId: string, itemId: string, delta: string) {
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: sidecarEvent.textDelta,
        params: { threadId, itemId, delta },
      },
    },
  };
}

export function emitTurnStarted(workspaceId: string, threadId: string, turnId: string) {
  return {
    event: {
      workspace_id: workspaceId,
      message: { method: sidecarEvent.turnStarted, params: { threadId, turnId } },
    },
  };
}

export function emitTurnCompleted(
  workspaceId: string,
  threadId: string,
  turnId: string,
  outcome: "finished" | "error" | "cancelled" | "unknown",
  durationMs?: number,
) {
  const params: Record<string, unknown> = {
    threadId,
    turnId,
    outcome,
  };
  if (durationMs !== undefined) {
    params.duration = durationMs;
  }
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: sidecarEvent.turnCompleted,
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
  turnId?: string,
): Record<string, unknown> | undefined {
  if (update.type === "text-delta") {
    if (!update.text) return undefined;
    scratch.sawTextDelta = true;
    if (!scratch.assistantId) {
      scratch.assistantId = nextItemId("msg");
    }
    return emitAssistantDelta(workspaceId, threadId, scratch.assistantId, update.text);
  }
  if (update.type === "thinking-delta") {
    if (!update.text) return undefined;
    scratch.sawThinkingDelta = true;
    if (!scratch.reasoningId) {
      scratch.reasoningId = nextItemId("think");
    }
    return {
      event: {
        workspace_id: workspaceId,
        message: {
          method: sidecarEvent.thinkingDelta,
          params: {
            threadId,
            itemId: scratch.reasoningId,
            delta: update.text,
          },
        },
      },
    };
  }
  if (update.type === "tool-call-started" || update.type === "partial-tool-call") {
    return toolCallToEvent(workspaceId, threadId, {
      call_id: update.callId,
      name: toolName(update.toolCall),
      status: "running",
      args: toolArgs(update.toolCall),
    });
  }
  if (update.type === "tool-call-completed") {
    const failed = toolFailed(update.toolCall);
    return toolCallToEvent(workspaceId, threadId, {
      call_id: update.callId,
      name: toolName(update.toolCall),
      status: failed ? "error" : "completed",
      args: toolArgs(update.toolCall),
      result: toolResult(update.toolCall),
    });
  }
  if (update.type === "shell-tool-call-delta") {
    if (!update.content) return undefined;
    return {
      event: {
        workspace_id: workspaceId,
        message: {
          method: sidecarEvent.commandOutput,
          params: {
            threadId,
            itemId: update.callId,
            delta: update.content,
          },
        },
      },
    };
  }
  if (update.type === "turn-ended" && update.usage) {
    return usageToEvent(workspaceId, threadId, update.usage, turnId);
  }
  return undefined;
}

type NamedToolCall = {
  type?: string;
  args?: unknown;
  result?: { status?: string; value?: unknown; error?: unknown };
};

function toolName(toolCall: NamedToolCall): string {
  return typeof toolCall.type === "string" ? toolCall.type : "";
}

function toolArgs(toolCall: NamedToolCall): unknown {
  return toolCall.args;
}

function toolFailed(toolCall: NamedToolCall): boolean {
  return toolCall.result?.status === "error";
}

function toolResult(toolCall: NamedToolCall): unknown {
  if (!toolCall.result) return undefined;
  return toolCall.result.status === "error" ? toolCall.result.error : toolCall.result.value;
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
  turnId?: string,
): Record<string, unknown> {
  const breakdown = usageBreakdown(usage);
  return {
    event: {
      workspace_id: workspaceId,
      message: {
        method: sidecarEvent.tokenUsage,
        params: {
          threadId,
          turnId,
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
          method: sidecarEvent.toolStarted,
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
        message: { method: sidecarEvent.toolCompleted, params },
      },
    };
  }
  return undefined;
}
