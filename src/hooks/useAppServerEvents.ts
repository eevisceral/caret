import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { sidecarEvent } from "../services/cursorSdk/sdkToAppServer";
import type { AppServerEvent, ApprovalRequest, RunOutcome } from "../types";
import {
  getAppServerRequestId,
  isApprovalRequestMethod,
  normalizeApprovalRequestId,
} from "../utils/appServerEvents";

/** Preserves mcp display fields when `item/toolCall/completed` only includes ids (matches Rust). */
const pendingMcpToolCallDisplay = new Map<
  string,
  { server: string; tool: string; arguments: Record<string, unknown> }
>();

function mcpToolCallCacheKey(workspaceId: string, threadId: string, itemId: string) {
  return `${workspaceId}\0${threadId}\0${itemId}`;
}

function readWriteToolLabel(toolType: string, path: string): string {
  const t = toolType.toLowerCase();
  if (t === "read") {
    return path ? `Read ${path}` : "Read file";
  }
  if (t === "write") {
    return path ? `Write ${path}` : "Write file";
  }
  if (path) {
    return [toolType, path].filter(Boolean).join(" ");
  }
  return toolType || "Tool call";
}

function serializeParamForToolOutput(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

type AgentDelta = {
  workspaceId: string;
  threadId: string;
  itemId: string;
  delta: string;
};

type AgentCompleted = {
  workspaceId: string;
  threadId: string;
  itemId: string;
  text: string;
};

function readRunOutcome(value: unknown): RunOutcome {
  switch (value) {
    case "finished":
    case "error":
    case "cancelled":
      return value;
    default:
      return "unknown";
  }
}

type AppServerEventHandlers = {
  onWorkspaceConnected?: (workspaceId: string) => void;
  onRuntimeDisconnected?: () => void;
  onApprovalRequest?: (request: ApprovalRequest) => void;
  onAgentMessageDelta?: (event: AgentDelta) => void;
  onAgentMessageCompleted?: (event: AgentCompleted) => void;
  onAppServerEvent?: (event: AppServerEvent) => void;
  onTurnStarted?: (workspaceId: string, threadId: string, turnId: string) => void;
  onTurnCompleted?: (workspaceId: string, threadId: string, turnId: string, outcome: RunOutcome) => void;
  onTurnPlanUpdated?: (
    workspaceId: string,
    threadId: string,
    turnId: string,
    payload: { explanation: unknown; plan: unknown },
  ) => void;
  onItemStarted?: (workspaceId: string, threadId: string, item: Record<string, unknown>) => void;
  onItemCompleted?: (workspaceId: string, threadId: string, item: Record<string, unknown>) => void;
  onReasoningSummaryDelta?: (workspaceId: string, threadId: string, itemId: string, delta: string) => void;
  onReasoningTextDelta?: (workspaceId: string, threadId: string, itemId: string, delta: string) => void;
  onCommandOutputDelta?: (workspaceId: string, threadId: string, itemId: string, delta: string) => void;
  onFileChangeOutputDelta?: (workspaceId: string, threadId: string, itemId: string, delta: string) => void;
  onTurnDiffUpdated?: (workspaceId: string, threadId: string, diff: string) => void;
  onThreadTokenUsageUpdated?: (
    workspaceId: string,
    threadId: string,
    tokenUsage: Record<string, unknown>,
  ) => void;
  onAccountRateLimitsUpdated?: (
    workspaceId: string,
    rateLimits: Record<string, unknown>,
  ) => void;
};

export function useAppServerEvents(handlers: AppServerEventHandlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let canceled = false;
    listen<AppServerEvent>("app-server-event", (event) => {
      const h = handlersRef.current;
      const payload = event.payload;
      h.onAppServerEvent?.(payload);

      const { workspace_id, message } = payload;
      const method = String(message.method ?? "");

      // Handled in useThreads via onAppServerEvent (state migration); nothing else to route.
      if (method === sidecarEvent.threadRemap) {
        return;
      }

      if (method === "runtime-disconnected") {
        pendingMcpToolCallDisplay.clear();
        h.onRuntimeDisconnected?.();
        return;
      }

      if (method === sidecarEvent.connected) {
        h.onWorkspaceConnected?.(workspace_id);
        return;
      }

      if (isApprovalRequestMethod(method)) {
        const requestId = normalizeApprovalRequestId(getAppServerRequestId(payload));
        if (requestId != null) {
          h.onApprovalRequest?.({
            workspace_id,
            request_id: requestId,
            method,
            params: (message.params as Record<string, unknown>) ?? {},
          });
        }
        return;
      }

      if (method === "item/userMessage") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const text = String(params.text ?? "");
        if (threadId && itemId && text) {
          // Handle user message by creating an item
          h.onItemStarted?.(workspace_id, threadId, {
            id: itemId,
            type: "userMessage",
            content: [{ type: "text", text }],
          });
        }
        return;
      }

      if (method === sidecarEvent.toolStarted) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const toolType = String(params.toolType ?? params.tool_type ?? "");
        const path = String(params.path ?? "");
        const fnName = String(params.name ?? "");
        const argsPreview = String(params.argumentsPreview ?? params.arguments_preview ?? "");
        if (!threadId || !itemId) {
          return;
        }
        const server = "local";
        const tool =
          toolType.toLowerCase() === "function" && fnName
            ? fnName
            : readWriteToolLabel(toolType, path);
        const argPayload: Record<string, unknown> = {};
        if (toolType) {
          argPayload.toolType = toolType;
        }
        if (path) {
          argPayload.path = path;
        }
        if (fnName) {
          argPayload.name = fnName;
        }
        if (argsPreview) {
          argPayload.preview = argsPreview;
        }
        const item: Record<string, unknown> = {
          id: itemId,
          type: "mcpToolCall",
          server,
          tool,
          status: "in_progress",
        };
        if (Object.keys(argPayload).length > 0) {
          item.arguments = argPayload;
        }
        pendingMcpToolCallDisplay.set(mcpToolCallCacheKey(workspace_id, threadId, itemId), {
          server,
          tool,
          arguments: argPayload,
        });
        h.onItemStarted?.(workspace_id, threadId, item);
        return;
      }

      if (method === sidecarEvent.toolCompleted) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        if (!threadId || !itemId) {
          return;
        }
        const key = mcpToolCallCacheKey(workspace_id, threadId, itemId);
        const meta = pendingMcpToolCallDisplay.get(key);
        pendingMcpToolCallDisplay.delete(key);
        const resultRaw =
          params.resultPreview ??
          params.result_preview ??
          params.result ??
          params.output ??
          params.data;
        const errorRaw = params.error;
        const resultText =
          resultRaw !== undefined && resultRaw !== null
            ? serializeParamForToolOutput(resultRaw)
            : undefined;
        const errorText =
          errorRaw !== undefined && errorRaw !== null
            ? serializeParamForToolOutput(errorRaw)
            : undefined;
        const named = typeof params.name === "string" ? params.name.trim() : "";
        const server = meta?.server ?? "local";
        const tool = meta?.tool ?? (named.length > 0 ? named : "Tool call");
        const argPayload = meta?.arguments ?? {};
        const item: Record<string, unknown> = {
          id: itemId,
          type: "mcpToolCall",
          server,
          tool,
          status: "completed",
        };
        if (Object.keys(argPayload).length > 0) {
          item.arguments = argPayload;
        }
        if (errorText !== undefined && errorText.length > 0) {
          item.error = errorText;
        } else if (resultText !== undefined) {
          item.result = resultText;
        }
        h.onItemCompleted?.(workspace_id, threadId, item);
        return;
      }

      if (method === sidecarEvent.textDelta) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const delta = String(params.delta ?? "");
        if (threadId && itemId && delta) {
          h.onAgentMessageDelta?.({
            workspaceId: workspace_id,
            threadId,
            itemId,
            delta,
          });
        }
        return;
      }

      if (method === sidecarEvent.turnStarted) {
        const params = message.params as Record<string, unknown>;
        const turn = params.turn as Record<string, unknown> | undefined;
        const threadId = String(
          turn?.threadId ?? turn?.thread_id ?? params.threadId ?? params.thread_id ?? "",
        );
        const turnId = String(
          turn?.id ?? turn?.turnId ?? turn?.turn_id ?? params.turnId ?? params.turn_id ?? "",
        );
        if (threadId) {
          h.onTurnStarted?.(workspace_id, threadId, turnId);
        }
        return;
      }

      if (method === sidecarEvent.turnCompleted) {
        const params = message.params as Record<string, unknown>;
        const turn = params.turn as Record<string, unknown> | undefined;
        const threadId = String(
          turn?.threadId ?? turn?.thread_id ?? params.threadId ?? params.thread_id ?? "",
        );
        const turnId = String(
          turn?.id ?? turn?.turnId ?? turn?.turn_id ?? params.turnId ?? params.turn_id ?? "",
        );
        if (threadId) {
          h.onTurnCompleted?.(workspace_id, threadId, turnId, readRunOutcome(params.outcome));
        }
        return;
      }

      if (method === "turn/plan/updated") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const turnId = String(params.turnId ?? params.turn_id ?? "");
        if (threadId) {
          h.onTurnPlanUpdated?.(workspace_id, threadId, turnId, {
            explanation: params.explanation,
            plan: params.plan,
          });
        }
        return;
      }

      if (method === "turn/diff/updated") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const diff = String(params.diff ?? "");
        if (threadId && diff) {
          h.onTurnDiffUpdated?.(workspace_id, threadId, diff);
        }
        return;
      }

      if (method === sidecarEvent.tokenUsage) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const tokenUsage =
          (params.tokenUsage as Record<string, unknown> | undefined) ??
          (params.token_usage as Record<string, unknown> | undefined);
        if (threadId && tokenUsage) {
          h.onThreadTokenUsageUpdated?.(workspace_id, threadId, tokenUsage);
        }
        return;
      }

      if (method === "account/rateLimits/updated") {
        const params = message.params as Record<string, unknown>;
        const rateLimits =
          (params.rateLimits as Record<string, unknown> | undefined) ??
          (params.rate_limits as Record<string, unknown> | undefined);
        if (rateLimits) {
          h.onAccountRateLimitsUpdated?.(workspace_id, rateLimits);
        }
        return;
      }

      if (method === "item/completed") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const item = params.item as Record<string, unknown> | undefined;
        if (threadId && item) {
          h.onItemCompleted?.(workspace_id, threadId, item);
        }
        if (threadId && item?.type === "agentMessage") {
          const itemId = String(item.id ?? "");
          const text = String(item.text ?? "");
          if (itemId) {
            h.onAgentMessageCompleted?.({
              workspaceId: workspace_id,
              threadId,
              itemId,
              text,
            });
          }
        }
        return;
      }

      if (method === "item/started") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const item = params.item as Record<string, unknown> | undefined;
        if (threadId && item) {
          h.onItemStarted?.(workspace_id, threadId, item);
        }
        return;
      }

      if (method === sidecarEvent.thinkingDelta) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const delta = String(params.delta ?? "");
        if (threadId && itemId && delta) {
          h.onReasoningSummaryDelta?.(workspace_id, threadId, itemId, delta);
        }
        return;
      }

      if (method === "item/reasoning/textDelta") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const delta = String(params.delta ?? "");
        if (threadId && itemId && delta) {
          h.onReasoningTextDelta?.(workspace_id, threadId, itemId, delta);
        }
        return;
      }

      if (method === sidecarEvent.commandOutput) {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const delta = String(params.delta ?? "");
        if (threadId && itemId && delta) {
          h.onCommandOutputDelta?.(workspace_id, threadId, itemId, delta);
        }
        return;
      }

      if (method === "item/fileChange/outputDelta") {
        const params = message.params as Record<string, unknown>;
        const threadId = String(params.threadId ?? params.thread_id ?? "");
        const itemId = String(params.itemId ?? params.item_id ?? "");
        const delta = String(params.delta ?? "");
        if (threadId && itemId && delta) {
          h.onFileChangeOutputDelta?.(workspace_id, threadId, itemId, delta);
        }
        return;
      }
    }).then((handler) => {
      if (canceled) {
        try {
          handler();
        } catch {
          // Ignore unlisten errors when already removed.
        }
      } else {
        unlisten = handler;
      }
    });

    return () => {
      canceled = true;
      if (unlisten) {
        try {
          unlisten();
        } catch {
          // Ignore unlisten errors when already removed.
        }
      }
    };
  }, []);
}
