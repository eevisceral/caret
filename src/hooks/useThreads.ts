import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type MutableRefObject,
} from "react";
import type {
  ApprovalRequest,
  AppServerEvent,
  ConversationItem,
  DebugEntry,
  RateLimitSnapshot,
  ThreadSummary,
  ThreadTokenUsage,
  TurnPlan,
  TurnPlanStep,
  TurnPlanStepStatus,
  WorkspaceInfo,
} from "../types";
import { parseSendUserMessageTurnId } from "../utils/parseSendUserMessageTurnId";
import { pirateAgentFallbackLabel } from "../utils/pirateAgentIdentity";
import { previewThreadName } from "../utils/threadItems.listOps";
import { truncateText, truncateToolText } from "../utils/threadItems.shared";
import { isHighVolumeAppServerMethod, readDebugStreamVerboseFlag } from "./debugLogFilter";
import {
  respondToServerRequest,
  sendUserMessage as sendUserMessageService,
  startThread as startThreadService,
  listThreads as listThreadsService,
  resumeThread as resumeThreadService,
  archiveThread as archiveThreadService,
  getAccountRateLimits,
  interruptTurn as interruptTurnService,
} from "../services/tauri";
import { message } from "@tauri-apps/plugin-dialog";
import { useAppServerEvents } from "./useAppServerEvents";

const emptyItems: Record<string, ConversationItem[]> = {};
const MAX_ITEMS_PER_THREAD = 400;

type ThreadState = {
  activeThreadIdByWorkspace: Record<string, string | null>;
  itemsByThread: Record<string, ConversationItem[]>;
  threadsByWorkspace: Record<string, ThreadSummary[]>;
  threadStatusById: Record<
    string,
    { isProcessing: boolean; hasUnread: boolean; isReviewing: boolean }
  >;
  threadListLoadingByWorkspace: Record<string, boolean>;
  threadListErrorByWorkspace: Record<string, string | null>;
  activeTurnIdByThread: Record<string, string | null>;
  approvals: ApprovalRequest[];
  tokenUsageByThread: Record<string, ThreadTokenUsage>;
  rateLimitsByWorkspace: Record<string, RateLimitSnapshot | null>;
  planByThread: Record<string, TurnPlan | null>;
  /** Latest unified diff text from `turn/diff/updated` for the active turn; cleared on turn start. */
  turnDiffByThread: Record<string, string>;
};

type ThreadAction =
  | { type: "setActiveThreadId"; workspaceId: string; threadId: string | null }
  | { type: "ensureThread"; workspaceId: string; threadId: string; workspaceName: string }
  | { type: "removeThread"; workspaceId: string; threadId: string }
  | { type: "markProcessing"; threadId: string; isProcessing: boolean }
  | { type: "markReviewing"; threadId: string; isReviewing: boolean }
  | { type: "markUnread"; threadId: string; hasUnread: boolean }
  | { type: "addUserMessage"; threadId: string; text: string }
  | { type: "addAssistantMessage"; threadId: string; text: string }
  | { type: "setThreadName"; workspaceId: string; threadId: string; name: string }
  | { type: "appendAgentDelta"; threadId: string; itemId: string; delta: string }
  | { type: "completeAgentMessage"; threadId: string; itemId: string; text: string }
  | { type: "upsertItem"; threadId: string; item: ConversationItem }
  | { type: "setThreadItems"; threadId: string; items: ConversationItem[] }
  | {
      type: "appendReasoningSummary";
      threadId: string;
      itemId: string;
      delta: string;
    }
  | { type: "appendReasoningContent"; threadId: string; itemId: string; delta: string }
  | { type: "appendToolOutput"; threadId: string; itemId: string; delta: string }
  | { type: "setThreads"; workspaceId: string; threads: ThreadSummary[] }
  | {
      type: "setThreadListLoading";
      workspaceId: string;
      isLoading: boolean;
    }
  | { type: "setThreadListError"; workspaceId: string; error: string | null }
  | { type: "addApproval"; approval: ApprovalRequest }
  | { type: "removeApproval"; requestId: number | string }
  | { type: "setThreadTokenUsage"; threadId: string; tokenUsage: ThreadTokenUsage }
  | {
      type: "setRateLimits";
      workspaceId: string;
      rateLimits: RateLimitSnapshot | null;
    }
  | { type: "setActiveTurnId"; threadId: string; turnId: string | null }
  | { type: "setThreadPlan"; threadId: string; plan: TurnPlan | null }
  | { type: "clearThreadPlan"; threadId: string }
  | { type: "setTurnDiff"; threadId: string; diff: string }
  | {
      type: "remapThreadId";
      workspaceId: string;
      fromThreadId: string;
      toThreadId: string;
    };

const initialState: ThreadState = {
  activeThreadIdByWorkspace: {},
  itemsByThread: emptyItems,
  threadsByWorkspace: {},
  threadStatusById: {},
  threadListLoadingByWorkspace: {},
  threadListErrorByWorkspace: {},
  activeTurnIdByThread: {},
  approvals: [],
  tokenUsageByThread: {},
  rateLimitsByWorkspace: {},
  planByThread: {},
  turnDiffByThread: {},
};

function upsertItem(list: ConversationItem[], item: ConversationItem) {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) {
    return [...list, item];
  }
  const next = [...list];
  next[index] = { ...next[index], ...item };
  return next;
}

function normalizeItem(item: ConversationItem): ConversationItem {
  if (item.kind === "message") {
    return { ...item, text: truncateText(item.text) };
  }
  if (item.kind === "reasoning") {
    return {
      ...item,
      summary: truncateText(item.summary),
      content: truncateText(item.content),
    };
  }
  if (item.kind === "diff") {
    return { ...item, diff: truncateText(item.diff) };
  }
  if (item.kind === "tool") {
    return {
      ...item,
      title: truncateText(item.title, 200),
      detail: truncateText(item.detail, 2000),
      output: item.output
        ? truncateToolText(item.toolType, item.output)
        : item.output,
      changes: item.changes
        ? item.changes.map((change) => ({
            ...change,
            diff: change.diff
              ? truncateToolText(item.toolType, change.diff)
              : change.diff,
          }))
        : item.changes,
    };
  }
  return item;
}

function prepareThreadItems(items: ConversationItem[]) {
  const normalized = items.map((item) => normalizeItem(item));
  return normalized.length > MAX_ITEMS_PER_THREAD
    ? normalized.slice(-MAX_ITEMS_PER_THREAD)
    : normalized;
}

function replaceThreadItem(
  list: ConversationItem[],
  index: number,
  item: ConversationItem,
): ConversationItem[] {
  const next = list.slice();
  next[index] = normalizeItem(item);
  return next.length > MAX_ITEMS_PER_THREAD ? next.slice(-MAX_ITEMS_PER_THREAD) : next;
}

function threadReducer(state: ThreadState, action: ThreadAction): ThreadState {
  switch (action.type) {
    case "setActiveThreadId":
      return {
        ...state,
        activeThreadIdByWorkspace: {
          ...state.activeThreadIdByWorkspace,
          [action.workspaceId]: action.threadId,
        },
        threadStatusById: action.threadId
          ? {
              ...state.threadStatusById,
              [action.threadId]: {
                isProcessing:
                  state.threadStatusById[action.threadId]?.isProcessing ?? false,
                hasUnread: false,
                isReviewing:
                  state.threadStatusById[action.threadId]?.isReviewing ?? false,
              },
            }
          : state.threadStatusById,
      };
    case "ensureThread": {
      const list = state.threadsByWorkspace[action.workspaceId] ?? [];
      if (list.some((thread) => thread.id === action.threadId)) {
        return state;
      }
      const now = Date.now();
      const thread: ThreadSummary = {
        id: action.threadId,
        name: pirateAgentFallbackLabel({
          threadId: action.threadId,
          workspaceId: action.workspaceId,
          workspaceName: action.workspaceName,
        }),
        updatedAt: now,
        createdAt: now,
      };
      return {
        ...state,
        threadsByWorkspace: {
          ...state.threadsByWorkspace,
          [action.workspaceId]: [thread, ...list],
        },
        threadStatusById: {
          ...state.threadStatusById,
          [action.threadId]: {
            isProcessing: false,
            hasUnread: false,
            isReviewing: false,
          },
        },
        activeThreadIdByWorkspace: {
          ...state.activeThreadIdByWorkspace,
          [action.workspaceId]:
            state.activeThreadIdByWorkspace[action.workspaceId] ?? action.threadId,
        },
      };
    }
    case "removeThread": {
      const list = state.threadsByWorkspace[action.workspaceId] ?? [];
      const filtered = list.filter((thread) => thread.id !== action.threadId);
      const nextActive =
        state.activeThreadIdByWorkspace[action.workspaceId] === action.threadId
          ? filtered[0]?.id ?? null
          : state.activeThreadIdByWorkspace[action.workspaceId] ?? null;
      const { [action.threadId]: _, ...restItems } = state.itemsByThread;
      const { [action.threadId]: __, ...restStatus } = state.threadStatusById;
      const { [action.threadId]: ___, ...restTurns } = state.activeTurnIdByThread;
      const { [action.threadId]: ____, ...restPlans } = state.planByThread;
      const { [action.threadId]: _____, ...restTurnDiff } = state.turnDiffByThread;
      return {
        ...state,
        threadsByWorkspace: {
          ...state.threadsByWorkspace,
          [action.workspaceId]: filtered,
        },
        itemsByThread: restItems,
        threadStatusById: restStatus,
        activeTurnIdByThread: restTurns,
        planByThread: restPlans,
        turnDiffByThread: restTurnDiff,
        activeThreadIdByWorkspace: {
          ...state.activeThreadIdByWorkspace,
          [action.workspaceId]: nextActive,
        },
      };
    }
    case "markProcessing": {
      const previous = state.threadStatusById[action.threadId];
      if (previous && previous.isProcessing === action.isProcessing) {
        return state;
      }
      return {
        ...state,
        threadStatusById: {
          ...state.threadStatusById,
          [action.threadId]: {
            isProcessing: action.isProcessing,
            hasUnread: previous?.hasUnread ?? false,
            isReviewing: previous?.isReviewing ?? false,
          },
        },
      };
    }
    case "setActiveTurnId":
      return {
        ...state,
        activeTurnIdByThread: {
          ...state.activeTurnIdByThread,
          [action.threadId]: action.turnId,
        },
      };
    case "markReviewing":
      return {
        ...state,
        threadStatusById: {
          ...state.threadStatusById,
          [action.threadId]: {
            isProcessing:
              state.threadStatusById[action.threadId]?.isProcessing ?? false,
            hasUnread: state.threadStatusById[action.threadId]?.hasUnread ?? false,
            isReviewing: action.isReviewing,
          },
        },
      };
    case "markUnread":
      return {
        ...state,
        threadStatusById: {
          ...state.threadStatusById,
          [action.threadId]: {
            isProcessing:
              state.threadStatusById[action.threadId]?.isProcessing ?? false,
            hasUnread: action.hasUnread,
            isReviewing:
              state.threadStatusById[action.threadId]?.isReviewing ?? false,
          },
        },
      };
    case "addUserMessage": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const message: ConversationItem = {
        id: `${Date.now()}-user`,
        kind: "message",
        role: "user",
        text: action.text,
      };
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: prepareThreadItems([...list, message]),
        },
      };
    }
    case "addAssistantMessage": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const message: ConversationItem = {
        id: `${Date.now()}-assistant`,
        kind: "message",
        role: "assistant",
        text: action.text,
      };
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: prepareThreadItems([...list, message]),
        },
      };
    }
    case "setThreadName": {
      const list = state.threadsByWorkspace[action.workspaceId] ?? [];
      const next = list.map((thread) =>
        thread.id === action.threadId ? { ...thread, name: action.name } : thread,
      );
      return {
        ...state,
        threadsByWorkspace: {
          ...state.threadsByWorkspace,
          [action.workspaceId]: next,
        },
      };
    }
    case "appendAgentDelta": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const index = list.findIndex((msg) => msg.id === action.itemId);
      const next =
        index >= 0 && list[index].kind === "message"
          ? replaceThreadItem(list, index, {
              ...list[index],
              text: `${list[index].text}${action.delta}`,
            })
          : prepareThreadItems([
              ...list,
              {
                id: action.itemId,
                kind: "message",
                role: "assistant",
                text: action.delta,
              },
            ]);
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: next,
        },
      };
    }
    case "completeAgentMessage": {
      const list = [...(state.itemsByThread[action.threadId] ?? [])];
      const index = list.findIndex((msg) => msg.id === action.itemId);
      if (index >= 0 && list[index].kind === "message") {
        const existing = list[index];
        list[index] = {
          ...existing,
          text: action.text || existing.text,
        };
      } else {
        list.push({
          id: action.itemId,
          kind: "message",
          role: "assistant",
          text: action.text,
        });
      }
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: prepareThreadItems(list),
        },
      };
    }
    case "upsertItem": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const item = normalizeItem(action.item);
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: prepareThreadItems(upsertItem(list, item)),
        },
      };
    }
    case "setThreadItems":
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: prepareThreadItems(action.items),
        },
      };
    case "appendReasoningSummary": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const index = list.findIndex((entry) => entry.id === action.itemId);
      const base =
        index >= 0 && list[index].kind === "reasoning"
          ? (list[index] as ConversationItem)
          : {
              id: action.itemId,
              kind: "reasoning",
              summary: "",
              content: "",
            };
      const updated: ConversationItem = {
        ...base,
        summary: `${"summary" in base ? base.summary : ""}${action.delta}`,
      } as ConversationItem;
      const next =
        index >= 0
          ? replaceThreadItem(list, index, updated)
          : prepareThreadItems([...list, updated]);
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: next,
        },
      };
    }
    case "appendReasoningContent": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const index = list.findIndex((entry) => entry.id === action.itemId);
      const base =
        index >= 0 && list[index].kind === "reasoning"
          ? (list[index] as ConversationItem)
          : {
              id: action.itemId,
              kind: "reasoning",
              summary: "",
              content: "",
            };
      const updated: ConversationItem = {
        ...base,
        content: `${"content" in base ? base.content : ""}${action.delta}`,
      } as ConversationItem;
      const next =
        index >= 0
          ? replaceThreadItem(list, index, updated)
          : prepareThreadItems([...list, updated]);
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: next,
        },
      };
    }
    case "appendToolOutput": {
      const list = state.itemsByThread[action.threadId] ?? [];
      const index = list.findIndex((entry) => entry.id === action.itemId);
      if (index < 0 || list[index].kind !== "tool") {
        return state;
      }
      const existing = list[index];
      const updated: ConversationItem = {
        ...existing,
        output: `${existing.output ?? ""}${action.delta}`,
      } as ConversationItem;
      return {
        ...state,
        itemsByThread: {
          ...state.itemsByThread,
          [action.threadId]: replaceThreadItem(list, index, updated),
        },
      };
    }
    case "addApproval":
      return { ...state, approvals: [...state.approvals, action.approval] };
    case "removeApproval": {
      const id = action.requestId;
      return {
        ...state,
        approvals: state.approvals.filter(
          (item) => String(item.request_id) !== String(id),
        ),
      };
    }
    case "setThreads": {
      const wid = action.workspaceId;
      const incoming = action.threads;
      const incomingIds = new Set(incoming.map((t) => t.id));
      const prev = state.threadsByWorkspace[wid] ?? [];
      const activeId = state.activeThreadIdByWorkspace[wid] ?? null;
      /**
       * `listThreads`/`Agent.list` can lag behind a just-created local thread entry. Replacing the list
       * wholesale dropped in-flight threads and removed map units until a refresh.
       */
      const preserved = prev.filter((t) => {
        if (incomingIds.has(t.id)) {
          return false;
        }
        const hasLocalItems = (state.itemsByThread[t.id]?.length ?? 0) > 0;
        const isActive = activeId === t.id;
        return hasLocalItems || isActive;
      });
      const merged = [...incoming, ...preserved].sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
      );
      return {
        ...state,
        threadsByWorkspace: {
          ...state.threadsByWorkspace,
          [wid]: merged,
        },
      };
    }
    case "setThreadListLoading":
      return {
        ...state,
        threadListLoadingByWorkspace: {
          ...state.threadListLoadingByWorkspace,
          [action.workspaceId]: action.isLoading,
        },
      };
    case "setThreadListError":
      return {
        ...state,
        threadListErrorByWorkspace: {
          ...state.threadListErrorByWorkspace,
          [action.workspaceId]: action.error,
        },
      };
    case "setThreadTokenUsage":
      return {
        ...state,
        tokenUsageByThread: {
          ...state.tokenUsageByThread,
          [action.threadId]: action.tokenUsage,
        },
      };
    case "setRateLimits":
      return {
        ...state,
        rateLimitsByWorkspace: {
          ...state.rateLimitsByWorkspace,
          [action.workspaceId]: action.rateLimits,
        },
      };
    case "setThreadPlan":
      return {
        ...state,
        planByThread: {
          ...state.planByThread,
          [action.threadId]: action.plan,
        },
      };
    case "clearThreadPlan": {
      const { [action.threadId]: _diff, ...restTurnDiff } = state.turnDiffByThread;
      return {
        ...state,
        planByThread: {
          ...state.planByThread,
          [action.threadId]: null,
        },
        turnDiffByThread: restTurnDiff,
      };
    }
    case "setTurnDiff":
      return {
        ...state,
        turnDiffByThread: {
          ...state.turnDiffByThread,
          [action.threadId]: truncateText(action.diff),
        },
      };
    case "remapThreadId": {
      const { fromThreadId, toThreadId, workspaceId } = action;
      if (fromThreadId === toThreadId) {
        return state;
      }

      const workspaceThreads = state.threadsByWorkspace[workspaceId] ?? [];
      const nextThreadsByWorkspace = {
        ...state.threadsByWorkspace,
        [workspaceId]: workspaceThreads.map((t) =>
          t.id === fromThreadId ? { ...t, id: toThreadId } : t,
        ),
      };

      const { [fromThreadId]: migratedItems, ...restItems } = state.itemsByThread;
      const nextItemsByThread =
        migratedItems !== undefined
          ? { ...restItems, [toThreadId]: migratedItems }
          : restItems;

      const { [fromThreadId]: migratedStatus, ...restStatus } = state.threadStatusById;
      const nextStatus =
        migratedStatus !== undefined
          ? { ...restStatus, [toThreadId]: migratedStatus }
          : restStatus;

      const { [fromThreadId]: migratedTurnId, ...restTurns } = state.activeTurnIdByThread;
      const nextTurns =
        migratedTurnId !== undefined
          ? { ...restTurns, [toThreadId]: migratedTurnId }
          : restTurns;

      const { [fromThreadId]: migratedPlan, ...restPlans } = state.planByThread;
      const nextPlans =
        migratedPlan !== undefined
          ? { ...restPlans, [toThreadId]: migratedPlan }
          : restPlans;

      const { [fromThreadId]: migratedDiff, ...restDiffs } = state.turnDiffByThread;
      const nextDiffs =
        migratedDiff !== undefined
          ? { ...restDiffs, [toThreadId]: migratedDiff }
          : restDiffs;

      const { [fromThreadId]: migratedUsage, ...restUsage } = state.tokenUsageByThread;
      const nextUsage =
        migratedUsage !== undefined
          ? { ...restUsage, [toThreadId]: migratedUsage }
          : restUsage;

      const nextActiveById: Record<string, string | null> = {};
      for (const [wid, tid] of Object.entries(state.activeThreadIdByWorkspace)) {
        nextActiveById[wid] = tid === fromThreadId ? toThreadId : tid;
      }

      const nextApprovals = state.approvals.map((a) => {
        if (a.workspace_id !== workspaceId) {
          return a;
        }
        const p = a.params as Record<string, unknown>;
        const tid = String(p?.threadId ?? p?.thread_id ?? "").trim();
        if (tid === fromThreadId) {
          return {
            ...a,
            params: { ...p, threadId: toThreadId, thread_id: toThreadId },
          };
        }
        return a;
      });

      return {
        ...state,
        threadsByWorkspace: nextThreadsByWorkspace,
        itemsByThread: nextItemsByThread,
        threadStatusById: nextStatus,
        activeTurnIdByThread: nextTurns,
        planByThread: nextPlans,
        turnDiffByThread: nextDiffs,
        tokenUsageByThread: nextUsage,
        activeThreadIdByWorkspace: nextActiveById,
        approvals: nextApprovals,
      };
    }
    default:
      return state;
  }
}

/** @internal Exported for unit tests (reducer behavior). */
export function threadReducerForTests(state: ThreadState, action: ThreadAction): ThreadState {
  return threadReducer(state, action);
}

/** @internal Exported for unit tests. */
export type ThreadStateForTests = ThreadState;

/** @internal Exported for unit tests. */
export const initialThreadStateForTests: ThreadState = initialState;

type UseThreadsOptions = {
  activeWorkspace: WorkspaceInfo | null;
  /** Resolve display names for pirate thread labels and `ensureThread`. */
  workspaces: WorkspaceInfo[];
  onWorkspaceConnected: (id: string) => void;
  onDebug?: (entry: DebugEntry) => void;
  /** IDs still present in the app workspace list; used to suppress stale IPC errors after removal. */
  knownWorkspaceIdsRef?: MutableRefObject<Set<string>>;
  model?: string | null;
  accessMode?: "read-only" | "current" | "full-access";
  onMessageActivity?: () => void;
  /** Move composer queue and other id-keyed UI when a provisional thread becomes the SDK agent id. */
  onThreadRemapped?: (fromThreadId: string, toThreadId: string) => void;
};

function asString(value: unknown) {
  return typeof value === "string" ? value : value ? String(value) : "";
}

/** Resolves `threadId` from `start_thread` invoke payload (`threadId` / nested `result`). */
function extractStartThreadId(response: unknown): string {
  const r = (response && typeof response === "object" ? response : {}) as Record<
    string,
    unknown
  >;
  const res = (
    r.result && typeof r.result === "object" ? r.result : {}
  ) as Record<string, unknown>;
  const fromKeys = (o: Record<string, unknown>) => {
    const v = o.threadId ?? o.thread_id;
    if (typeof v === "string" && v.trim()) {
      return v.trim();
    }
    return "";
  };
  const direct = fromKeys(r) || fromKeys(res);
  if (direct) {
    return direct;
  }
  const thread = (res.thread ?? r.thread) as Record<string, unknown> | undefined;
  if (thread && typeof thread === "object" && thread.id != null) {
    const id = asString(thread.id);
    return id.trim();
  }
  return "";
}

function parseReviewTarget(input: string) {
  const trimmed = input.trim();
  const rest = trimmed.replace(/^\/review\b/i, "").trim();
  if (!rest) {
    return { type: "uncommittedChanges" } as const;
  }
  const lower = rest.toLowerCase();
  if (lower.startsWith("base ")) {
    const branch = rest.slice(5).trim();
    return { type: "baseBranch", branch } as const;
  }
  if (lower.startsWith("commit ")) {
    const payload = rest.slice(7).trim();
    const [sha, ...titleParts] = payload.split(/\s+/);
    const title = titleParts.join(" ").trim();
    return {
      type: "commit",
      sha,
      ...(title ? { title } : {}),
    } as const;
  }
  if (lower.startsWith("custom ")) {
    const instructions = rest.slice(7).trim();
    return { type: "custom", instructions } as const;
  }
  return { type: "custom", instructions: rest } as const;
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

function normalizeTokenUsage(raw: Record<string, unknown>): ThreadTokenUsage {
  const total = (raw.total as Record<string, unknown>) ?? {};
  const last = (raw.last as Record<string, unknown>) ?? {};
  return {
    total: {
      totalTokens: asNumber(total.totalTokens ?? total.total_tokens),
      inputTokens: asNumber(total.inputTokens ?? total.input_tokens),
      cachedInputTokens: asNumber(
        total.cachedInputTokens ?? total.cached_input_tokens,
      ),
      outputTokens: asNumber(total.outputTokens ?? total.output_tokens),
      reasoningOutputTokens: asNumber(
        total.reasoningOutputTokens ?? total.reasoning_output_tokens,
      ),
    },
    last: {
      totalTokens: asNumber(last.totalTokens ?? last.total_tokens),
      inputTokens: asNumber(last.inputTokens ?? last.input_tokens),
      cachedInputTokens: asNumber(last.cachedInputTokens ?? last.cached_input_tokens),
      outputTokens: asNumber(last.outputTokens ?? last.output_tokens),
      reasoningOutputTokens: asNumber(
        last.reasoningOutputTokens ?? last.reasoning_output_tokens,
      ),
    },
    modelContextWindow: (() => {
      const value = raw.modelContextWindow ?? raw.model_context_window;
      if (typeof value === "number") {
        return value;
      }
      if (typeof value === "string") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    })(),
  };
}

function normalizeRateLimits(raw: Record<string, unknown>): RateLimitSnapshot {
  const primary = (raw.primary as Record<string, unknown>) ?? null;
  const secondary = (raw.secondary as Record<string, unknown>) ?? null;
  const credits = (raw.credits as Record<string, unknown>) ?? null;
  return {
    primary: primary
      ? {
          usedPercent: asNumber(primary.usedPercent ?? primary.used_percent),
          windowDurationMins: (() => {
            const value = primary.windowDurationMins ?? primary.window_duration_mins;
            if (typeof value === "number") {
              return value;
            }
            if (typeof value === "string") {
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : null;
            }
            return null;
          })(),
          resetsAt: (() => {
            const value = primary.resetsAt ?? primary.resets_at;
            if (typeof value === "number") {
              return value;
            }
            if (typeof value === "string") {
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : null;
            }
            return null;
          })(),
        }
      : null,
    secondary: secondary
      ? {
          usedPercent: asNumber(secondary.usedPercent ?? secondary.used_percent),
          windowDurationMins: (() => {
            const value = secondary.windowDurationMins ?? secondary.window_duration_mins;
            if (typeof value === "number") {
              return value;
            }
            if (typeof value === "string") {
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : null;
            }
            return null;
          })(),
          resetsAt: (() => {
            const value = secondary.resetsAt ?? secondary.resets_at;
            if (typeof value === "number") {
              return value;
            }
            if (typeof value === "string") {
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : null;
            }
            return null;
          })(),
        }
      : null,
    credits: credits
      ? {
          hasCredits: Boolean(credits.hasCredits ?? credits.has_credits),
          unlimited: Boolean(credits.unlimited),
          balance: typeof credits.balance === "string" ? credits.balance : null,
        }
      : null,
    planType: typeof raw.planType === "string"
      ? raw.planType
      : typeof raw.plan_type === "string"
        ? raw.plan_type
        : null,
  };
}

export function extractRateLimitsPayload(
  response: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!response) {
    return null;
  }
  const result = (response.result as Record<string, unknown> | undefined) ?? null;
  const fromResult =
    (result?.rateLimits as Record<string, unknown> | null | undefined) ??
    (result?.rate_limits as Record<string, unknown> | null | undefined);
  if (fromResult !== undefined) {
    return fromResult ?? null;
  }
  const direct =
    (response.rateLimits as Record<string, unknown> | null | undefined) ??
    (response.rate_limits as Record<string, unknown> | null | undefined);
  if (direct !== undefined) {
    return direct ?? null;
  }
  return null;
}

function normalizePlanStepStatus(value: unknown): TurnPlanStepStatus {
  const raw = typeof value === "string" ? value : "";
  const normalized = raw.replace(/[_\s-]/g, "").toLowerCase();
  if (normalized === "inprogress") {
    return "inProgress";
  }
  if (normalized === "completed") {
    return "completed";
  }
  return "pending";
}

function normalizePlanUpdate(
  turnId: string,
  explanation: unknown,
  plan: unknown,
): TurnPlan | null {
  const steps = Array.isArray(plan)
    ? plan
        .map((entry) => {
          const step = asString((entry as Record<string, unknown>)?.step ?? "");
          if (!step) {
            return null;
          }
          return {
            step,
            status: normalizePlanStepStatus(
              (entry as Record<string, unknown>)?.status,
            ),
          } satisfies TurnPlanStep;
        })
        .filter((entry): entry is TurnPlanStep => Boolean(entry))
    : [];
  const note = asString(explanation).trim();
  if (!steps.length && !note) {
    return null;
  }
  return {
    turnId,
    explanation: note ? note : null,
    steps,
  };
}

function formatReviewLabel(target: ReturnType<typeof parseReviewTarget>) {
  if (target.type === "uncommittedChanges") {
    return "current changes";
  }
  if (target.type === "baseBranch") {
    return `base branch ${target.branch}`;
  }
  if (target.type === "commit") {
    return target.title
      ? `commit ${target.sha}: ${target.title}`
      : `commit ${target.sha}`;
  }
  const instructions = target.instructions.trim();
  if (!instructions) {
    return "custom review";
  }
  return instructions.length > 80
    ? `${instructions.slice(0, 80)}…`
    : instructions;
}

function buildConversationItem(item: Record<string, unknown>): ConversationItem | null {
  const type = asString(item.type);
  const id = asString(item.id);
  if (!id || !type) {
    return null;
  }
  if (type === "agentMessage" || type === "userMessage") {
    return null;
  }
  if (type === "reasoning") {
    const summary = asString(item.summary ?? "");
    const content = Array.isArray(item.content)
      ? item.content.map((entry) => asString(entry)).join("\n")
      : asString(item.content ?? "");
    return { id, kind: "reasoning", summary, content };
  }
  if (type === "commandExecution") {
    const command = Array.isArray(item.command)
      ? item.command.map((part) => asString(part)).join(" ")
      : asString(item.command ?? "");
    return {
      id,
      kind: "tool",
      toolType: type,
      title: command ? `Command: ${command}` : "Command",
      detail: asString(item.cwd ?? ""),
      status: asString(item.status ?? ""),
      output: asString(item.aggregatedOutput ?? ""),
    };
  }
  if (type === "fileChange") {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const normalizedChanges = changes
      .map((change) => {
        const path = asString(change?.path ?? "");
        const kind = change?.kind as Record<string, unknown> | string | undefined;
        const kindType =
          typeof kind === "string"
            ? kind
            : typeof kind === "object" && kind
              ? asString((kind as Record<string, unknown>).type ?? "")
              : "";
        const normalizedKind = kindType ? kindType.toLowerCase() : "";
        const diff = asString(change?.diff ?? "");
        return { path, kind: normalizedKind || undefined, diff: diff || undefined };
      })
      .filter((change) => change.path);
    const formattedChanges = normalizedChanges
      .map((change) => {
        const prefix =
          change.kind === "add"
            ? "A"
            : change.kind === "delete"
              ? "D"
              : change.kind
                ? "M"
                : "";
        return [prefix, change.path].filter(Boolean).join(" ");
      })
      .filter(Boolean);
    const paths = formattedChanges.join(", ");
    const diffOutput = normalizedChanges
      .map((change) => change.diff ?? "")
      .filter(Boolean)
      .join("\n\n");
    return {
      id,
      kind: "tool",
      toolType: type,
      title: "File changes",
      detail: paths || "Pending changes",
      status: asString(item.status ?? ""),
      output: diffOutput,
      changes: normalizedChanges,
    };
  }
  if (type === "mcpToolCall") {
    const server = asString(item.server ?? "");
    const tool = asString(item.tool ?? "");
    const args = item.arguments ? JSON.stringify(item.arguments, null, 2) : "";
    return {
      id,
      kind: "tool",
      toolType: type,
      title: `Tool: ${server}${tool ? ` / ${tool}` : ""}`,
      detail: args,
      status: asString(item.status ?? ""),
      output: asString(item.result ?? item.error ?? ""),
    };
  }
  if (type === "webSearch") {
    return {
      id,
      kind: "tool",
      toolType: type,
      title: "Web search",
      detail: asString(item.query ?? ""),
      status: "",
      output: "",
    };
  }
  if (type === "imageView") {
    return {
      id,
      kind: "tool",
      toolType: type,
      title: "Image view",
      detail: asString(item.path ?? ""),
      status: "",
      output: "",
    };
  }
  if (type === "enteredReviewMode" || type === "exitedReviewMode") {
    return {
      id,
      kind: "review",
      state: type === "enteredReviewMode" ? "started" : "completed",
      text: asString(item.review ?? ""),
    };
  }
  return null;
}

function userInputsToText(inputs: Array<Record<string, unknown>>) {
  return inputs
    .map((input) => {
      const type = asString(input.type);
      if (type === "text") {
        return asString(input.text);
      }
      if (type === "skill") {
        const name = asString(input.name);
        return name ? `$${name}` : "";
      }
      if (type === "image" || type === "localImage") {
        return "[image]";
      }
      return "";
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

function buildConversationItemFromThreadItem(
  item: Record<string, unknown>,
): ConversationItem | null {
  const type = asString(item.type);
  const id = asString(item.id);
  if (!id || !type) {
    return null;
  }
  if (type === "userMessage") {
    const content = Array.isArray(item.content) ? item.content : [];
    const text = userInputsToText(content);
    return {
      id,
      kind: "message",
      role: "user",
      text: text || "[message]",
    };
  }
  if (type === "agentMessage") {
    return {
      id,
      kind: "message",
      role: "assistant",
      text: asString(item.text),
    };
  }
  if (type === "reasoning") {
    const summary = Array.isArray(item.summary)
      ? item.summary.map((entry) => asString(entry)).join("\n")
      : asString(item.summary ?? "");
    const content = Array.isArray(item.content)
      ? item.content.map((entry) => asString(entry)).join("\n")
      : asString(item.content ?? "");
    return { id, kind: "reasoning", summary, content };
  }
  return buildConversationItem(item);
}

function buildItemsFromThread(thread: Record<string, unknown>) {
  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  const items: ConversationItem[] = [];
  turns.forEach((turn) => {
    const turnRecord = turn as Record<string, unknown>;
    const turnItems = Array.isArray(turnRecord.items)
      ? (turnRecord.items as Record<string, unknown>[])
      : [];
    turnItems.forEach((item) => {
      const converted = buildConversationItemFromThreadItem(item);
      if (converted) {
        items.push(converted);
      }
    });
  });
  return items;
}

function isReviewingFromThread(thread: Record<string, unknown>) {
  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  let reviewing = false;
  turns.forEach((turn) => {
    const turnRecord = turn as Record<string, unknown>;
    const turnItems = Array.isArray(turnRecord.items)
      ? (turnRecord.items as Record<string, unknown>[])
      : [];
    turnItems.forEach((item) => {
      const type = asString(item?.type ?? "");
      if (type === "enteredReviewMode") {
        reviewing = true;
      } else if (type === "exitedReviewMode") {
        reviewing = false;
      }
    });
  });
  return reviewing;
}

function chooseRicherItem(remote: ConversationItem, local: ConversationItem) {
  if (remote.kind !== local.kind) {
    return remote;
  }
  if (remote.kind === "message" && local.kind === "message") {
    return local.text.length > remote.text.length ? local : remote;
  }
  if (remote.kind === "reasoning" && local.kind === "reasoning") {
    const remoteLength = remote.summary.length + remote.content.length;
    const localLength = local.summary.length + local.content.length;
    return localLength > remoteLength ? local : remote;
  }
  if (remote.kind === "tool" && local.kind === "tool") {
    const remoteLength = (remote.output ?? "").length;
    const localLength = (local.output ?? "").length;
    const base = localLength > remoteLength ? local : remote;
    return {
      ...base,
      status: remote.status ?? local.status,
      output: localLength > remoteLength ? local.output : remote.output,
      changes: remote.changes ?? local.changes,
    };
  }
  if (remote.kind === "diff" && local.kind === "diff") {
    const useLocal = local.diff.length > remote.diff.length;
    return {
      ...remote,
      diff: useLocal ? local.diff : remote.diff,
      status: remote.status ?? local.status,
    };
  }
  return remote;
}

function mergeThreadItems(
  remoteItems: ConversationItem[],
  localItems: ConversationItem[],
) {
  if (!localItems.length) {
    return remoteItems;
  }
  const byId = new Map(remoteItems.map((item) => [item.id, item]));
  const merged = remoteItems.map((item) => {
    const local = localItems.find((entry) => entry.id === item.id);
    return local ? chooseRicherItem(item, local) : item;
  });
  localItems.forEach((item) => {
    if (!byId.has(item.id)) {
      merged.push(item);
    }
  });
  return merged;
}

export function useThreads({
  activeWorkspace,
  workspaces,
  onWorkspaceConnected,
  onDebug,
  knownWorkspaceIdsRef,
  model,
  accessMode,
  onMessageActivity,
  onThreadRemapped,
}: UseThreadsOptions) {
  const [state, dispatch] = useReducer(threadReducer, initialState);
  const workspaceNameById = useMemo(
    () => new Map(workspaces.map((w) => [w.id, w.name] as const)),
    [workspaces],
  );
  const workspaceDisplayName = useCallback(
    (workspaceId: string) => workspaceNameById.get(workspaceId) ?? "",
    [workspaceNameById],
  );
  const loadedThreads = useRef<Record<string, boolean>>({});
  const onThreadRemappedRef = useRef(onThreadRemapped);
  onThreadRemappedRef.current = onThreadRemapped;
  const remapThread = useCallback((workspaceId: string, fromThreadId: string, toThreadId: string) => {
    if (!fromThreadId || !toThreadId || fromThreadId === toThreadId) {
      return;
    }
    dispatch({
      type: "remapThreadId",
      workspaceId,
      fromThreadId,
      toThreadId,
    });
    if (loadedThreads.current[fromThreadId]) {
      loadedThreads.current[toThreadId] = loadedThreads.current[fromThreadId];
      delete loadedThreads.current[fromThreadId];
    }
    onThreadRemappedRef.current?.(fromThreadId, toThreadId);
  }, []);
  const itemsByThreadRef = useRef(state.itemsByThread);
  itemsByThreadRef.current = state.itemsByThread;

  const activeWorkspaceId = activeWorkspace?.id ?? null;
  const activeThreadId = useMemo(() => {
    if (!activeWorkspaceId) {
      return null;
    }
    return state.activeThreadIdByWorkspace[activeWorkspaceId] ?? null;
  }, [activeWorkspaceId, state.activeThreadIdByWorkspace]);
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  /** Suppress duplicate approval responses while an invoke is in flight. */
  const approvalResponseInFlightRef = useRef(false);
  /** Threads the user stopped before `send` returned a turn id. */
  const stopRequestedRef = useRef(new Set<string>());
  /** Ignore a late `turn-started` for a thread the user already stopped. */
  const stoppedThreadsRef = useRef(new Set<string>());
  const threadStatusRef = useRef(state.threadStatusById);
  threadStatusRef.current = state.threadStatusById;
  const activeTurnIdRef = useRef(state.activeTurnIdByThread);
  activeTurnIdRef.current = state.activeTurnIdByThread;

  const activeItems = useMemo(
    () => (activeThreadId ? state.itemsByThread[activeThreadId] ?? [] : []),
    [activeThreadId, state.itemsByThread],
  );

  const MAX_RECENT_TOOL_PATHS = 20;
  const activeThreadToolPaths = useMemo(() => {
    const seen = new Set<string>();
    const paths: string[] = [];
    for (let i = activeItems.length - 1; i >= 0 && paths.length < MAX_RECENT_TOOL_PATHS; i--) {
      const item = activeItems[i];
      if (item.kind !== "tool") continue;
      if (item.changes) {
        for (const change of item.changes) {
          if (change.path && !seen.has(change.path)) {
            seen.add(change.path);
            paths.push(change.path);
          }
        }
      }
      if (
        item.detail &&
        item.detail.startsWith("/") &&
        !item.detail.includes("\n") &&
        !seen.has(item.detail)
      ) {
        seen.add(item.detail);
        paths.push(item.detail);
      }
    }
    return paths;
  }, [activeItems]);

  const refreshAccountRateLimits = useCallback(
    async (workspaceId?: string) => {
      const targetId = workspaceId ?? activeWorkspaceId;
      if (!targetId) {
        return;
      }
      onDebug?.({
        id: `${Date.now()}-client-account-rate-limits`,
        timestamp: Date.now(),
        source: "client",
        label: "account/rateLimits/read",
        payload: { workspaceId: targetId },
      });
      try {
        const response = (await getAccountRateLimits(targetId)) as
          | Record<string, unknown>
          | undefined;
        onDebug?.({
          id: `${Date.now()}-server-account-rate-limits`,
          timestamp: Date.now(),
          source: "server",
          label: "account/rateLimits/read response",
          payload: response,
        });
        const rateLimits = extractRateLimitsPayload(response);
        dispatch({
          type: "setRateLimits",
          workspaceId: targetId,
          rateLimits: rateLimits ? normalizeRateLimits(rateLimits) : null,
        });
      } catch (error) {
        dispatch({
          type: "setRateLimits",
          workspaceId: targetId,
          rateLimits: null,
        });
        if (
          knownWorkspaceIdsRef &&
          !knownWorkspaceIdsRef.current.has(targetId)
        ) {
          return;
        }
        onDebug?.({
          id: `${Date.now()}-client-account-rate-limits-error`,
          timestamp: Date.now(),
          source: "error",
          label: "account/rateLimits/read error",
          payload: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [activeWorkspaceId, knownWorkspaceIdsRef, onDebug],
  );

  const handleWorkspaceConnected = useCallback(
    (workspaceId: string) => {
      onWorkspaceConnected(workspaceId);
      void refreshAccountRateLimits(workspaceId);
    },
    [onWorkspaceConnected, refreshAccountRateLimits],
  );

  type PendingStream = {
    kind: "agent" | "reasoningSummary" | "reasoningContent" | "tool";
    workspaceId: string;
    threadId: string;
    itemId: string;
    parts: string[];
  };
  const streamBuf = useRef(new Map<string, PendingStream>());
  const streamRaf = useRef(0);
  const flushStream = useCallback(() => {
    streamRaf.current = 0;
    const batch = [...streamBuf.current.values()];
    streamBuf.current.clear();
    let toolActivity = false;
    for (const entry of batch) {
      const delta = entry.parts.join("");
      if (!delta) continue;
      if (entry.kind === "agent") {
        dispatch({
          type: "ensureThread",
          workspaceId: entry.workspaceId,
          threadId: entry.threadId,
          workspaceName: workspaceDisplayName(entry.workspaceId),
        });
        dispatch({ type: "markProcessing", threadId: entry.threadId, isProcessing: true });
        dispatch({
          type: "appendAgentDelta",
          threadId: entry.threadId,
          itemId: entry.itemId,
          delta,
        });
      } else if (entry.kind === "reasoningSummary") {
        dispatch({
          type: "appendReasoningSummary",
          threadId: entry.threadId,
          itemId: entry.itemId,
          delta,
        });
      } else if (entry.kind === "reasoningContent") {
        dispatch({
          type: "appendReasoningContent",
          threadId: entry.threadId,
          itemId: entry.itemId,
          delta,
        });
      } else {
        toolActivity = true;
        dispatch({ type: "markProcessing", threadId: entry.threadId, isProcessing: true });
        dispatch({
          type: "appendToolOutput",
          threadId: entry.threadId,
          itemId: entry.itemId,
          delta,
        });
      }
    }
    if (toolActivity) {
      try {
        void onMessageActivity?.();
      } catch {
        // Ignore refresh errors to avoid breaking the UI.
      }
    }
  }, [onMessageActivity, workspaceDisplayName]);
  const queueStream = useCallback(
    (entry: Omit<PendingStream, "parts"> & { delta: string }) => {
      const key = `${entry.kind}\0${entry.threadId}\0${entry.itemId}`;
      const existing = streamBuf.current.get(key);
      if (existing) {
        existing.parts.push(entry.delta);
      } else {
        streamBuf.current.set(key, { ...entry, parts: [entry.delta] });
      }
      if (streamRaf.current === 0) {
        streamRaf.current = window.setTimeout(() => flushStream(), 16);
      }
    },
    [flushStream],
  );
  useEffect(
    () => () => {
      if (streamRaf.current !== 0) {
        window.clearTimeout(streamRaf.current);
      }
    },
    [],
  );

  const handlers = useMemo(
    () => ({
      onWorkspaceConnected: handleWorkspaceConnected,
      onApprovalRequest: (approval: ApprovalRequest) => {
        dispatch({ type: "addApproval", approval });
      },
      onAppServerEvent: (event: AppServerEvent) => {
        const method = String(event.message?.method ?? "");
        const highVolume = isHighVolumeAppServerMethod(method);
        if (!highVolume) {
          flushStream();
        }
        if (!highVolume || readDebugStreamVerboseFlag()) {
          const inferredSource =
            method === "stderr" ? "stderr" : "event";
          onDebug?.({
            id: `${Date.now()}-server-event`,
            timestamp: Date.now(),
            source: inferredSource,
            label: method || "event",
            payload: event,
          });
        }

        if (method === "thread-remap") {
          const params = (event.message.params ?? {}) as Record<string, unknown>;
          const fromThreadId = String(
            params.fromThreadId ?? params.from_thread_id ?? "",
          );
          const toThreadId = String(
            params.toThreadId ?? params.to_thread_id ?? "",
          );
          if (fromThreadId && toThreadId && fromThreadId !== toThreadId) {
            remapThread(event.workspace_id, fromThreadId, toThreadId);
          }
        }
      },
      onAgentMessageDelta: ({
        workspaceId,
        threadId,
        itemId,
        delta,
      }: {
        workspaceId: string;
        threadId: string;
        itemId: string;
        delta: string;
      }) => {
        queueStream({ kind: "agent", workspaceId, threadId, itemId, delta });
      },
      onAgentMessageCompleted: ({
        workspaceId,
        threadId,
        itemId,
        text,
      }: {
        workspaceId: string;
        threadId: string;
        itemId: string;
        text: string;
      }) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        dispatch({ type: "completeAgentMessage", threadId, itemId, text });
        dispatch({ type: "markProcessing", threadId, isProcessing: false });
        try {
          void onMessageActivity?.();
        } catch {
          // Ignore refresh errors to avoid breaking the UI.
        }
        if (threadId !== activeThreadIdRef.current) {
          dispatch({ type: "markUnread", threadId, hasUnread: true });
        }
      },
      onItemStarted: (
        workspaceId: string,
        threadId: string,
        item: Record<string, unknown>,
      ) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        dispatch({ type: "markProcessing", threadId, isProcessing: true });
        const itemType = asString(item?.type ?? "");
        if (itemType === "enteredReviewMode") {
          dispatch({ type: "markReviewing", threadId, isReviewing: true });
        } else if (itemType === "exitedReviewMode") {
          dispatch({ type: "markReviewing", threadId, isReviewing: false });
          dispatch({ type: "markProcessing", threadId, isProcessing: false });
        }
        // Handle userMessage and agentMessage types using buildConversationItemFromThreadItem
        const converted =
          itemType === "userMessage" || itemType === "agentMessage"
            ? buildConversationItemFromThreadItem(item)
            : buildConversationItem(item);
        if (converted) {
          dispatch({ type: "upsertItem", threadId, item: converted });
        }
        try {
          void onMessageActivity?.();
        } catch {
          // Ignore refresh errors to avoid breaking the UI.
        }
      },
      onItemCompleted: (
        workspaceId: string,
        threadId: string,
        item: Record<string, unknown>,
      ) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        const itemType = asString(item?.type ?? "");
        if (itemType === "enteredReviewMode") {
          dispatch({ type: "markReviewing", threadId, isReviewing: true });
        } else if (itemType === "exitedReviewMode") {
          dispatch({ type: "markReviewing", threadId, isReviewing: false });
          dispatch({ type: "markProcessing", threadId, isProcessing: false });
        }
        const converted = buildConversationItem(item);
        if (converted) {
          dispatch({ type: "upsertItem", threadId, item: converted });
        }
        try {
          void onMessageActivity?.();
        } catch {
          // Ignore refresh errors to avoid breaking the UI.
        }
      },
      onReasoningSummaryDelta: (
        _workspaceId: string,
        threadId: string,
        itemId: string,
        delta: string,
      ) => {
        queueStream({
          kind: "reasoningSummary",
          workspaceId: _workspaceId,
          threadId,
          itemId,
          delta,
        });
      },
      onReasoningTextDelta: (
        _workspaceId: string,
        threadId: string,
        itemId: string,
        delta: string,
      ) => {
        queueStream({
          kind: "reasoningContent",
          workspaceId: _workspaceId,
          threadId,
          itemId,
          delta,
        });
      },
      onCommandOutputDelta: (
        workspaceId: string,
        threadId: string,
        itemId: string,
        delta: string,
      ) => {
        queueStream({ kind: "tool", workspaceId, threadId, itemId, delta });
      },
      onFileChangeOutputDelta: (
        workspaceId: string,
        threadId: string,
        itemId: string,
        delta: string,
      ) => {
        queueStream({ kind: "tool", workspaceId, threadId, itemId, delta });
      },
      onTurnStarted: (workspaceId: string, threadId: string, turnId: string) => {
        if (stoppedThreadsRef.current.has(threadId)) {
          dispatch({ type: "markProcessing", threadId, isProcessing: false });
          dispatch({ type: "setActiveTurnId", threadId, turnId: null });
          return;
        }
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        dispatch({ type: "markProcessing", threadId, isProcessing: true });
        dispatch({ type: "clearThreadPlan", threadId });
        if (turnId) {
          dispatch({ type: "setActiveTurnId", threadId, turnId });
        }
      },
      onTurnCompleted: (_workspaceId: string, threadId: string, _turnId: string) => {
        dispatch({ type: "markProcessing", threadId, isProcessing: false });
        dispatch({ type: "setActiveTurnId", threadId, turnId: null });
      },
      onTurnPlanUpdated: (
        workspaceId: string,
        threadId: string,
        turnId: string,
        payload: { explanation: unknown; plan: unknown },
      ) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        const normalized = normalizePlanUpdate(
          turnId,
          payload.explanation,
          payload.plan,
        );
        dispatch({ type: "setThreadPlan", threadId, plan: normalized });
      },
      onTurnDiffUpdated: (workspaceId: string, threadId: string, diff: string) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        dispatch({ type: "setTurnDiff", threadId, diff });
      },
      onThreadTokenUsageUpdated: (
        workspaceId: string,
        threadId: string,
        tokenUsage: Record<string, unknown>,
      ) => {
        dispatch({
          type: "ensureThread",
          workspaceId,
          threadId,
          workspaceName: workspaceDisplayName(workspaceId),
        });
        dispatch({
          type: "setThreadTokenUsage",
          threadId,
          tokenUsage: normalizeTokenUsage(tokenUsage),
        });
      },
      onAccountRateLimitsUpdated: (
        workspaceId: string,
        rateLimits: Record<string, unknown>,
      ) => {
        dispatch({
          type: "setRateLimits",
          workspaceId,
          rateLimits: normalizeRateLimits(rateLimits),
        });
      },
    }),
    [flushStream, handleWorkspaceConnected, onDebug, onMessageActivity, queueStream, remapThread, workspaceDisplayName],
  );

  useAppServerEvents(handlers);

  const startThreadForWorkspace = useCallback(
    async (workspaceId: string) => {
      onDebug?.({
        id: `${Date.now()}-client-thread-start`,
        timestamp: Date.now(),
        source: "client",
        label: "thread/start",
        payload: { workspaceId },
      });
      try {
        const response = await startThreadService(workspaceId);
        onDebug?.({
          id: `${Date.now()}-server-thread-start`,
          timestamp: Date.now(),
          source: "server",
          label: "thread/start response",
          payload: response,
        });
        const threadId = extractStartThreadId(response);
        if (threadId) {
          dispatch({
            type: "ensureThread",
            workspaceId,
            threadId,
            workspaceName: workspaceDisplayName(workspaceId),
          });
          dispatch({ type: "setActiveThreadId", workspaceId, threadId });
          loadedThreads.current[threadId] = true;
          return threadId;
        }
        return null;
      } catch (error) {
        onDebug?.({
          id: `${Date.now()}-client-thread-start-error`,
          timestamp: Date.now(),
          source: "error",
          label: "thread/start error",
          payload: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    [onDebug, workspaceDisplayName],
  );

  const startThread = useCallback(async () => {
    if (!activeWorkspaceId) {
      return null;
    }
    return startThreadForWorkspace(activeWorkspaceId);
  }, [activeWorkspaceId, startThreadForWorkspace]);

  const resumeThreadForWorkspace = useCallback(
    async (workspaceId: string, threadId: string, force = false) => {
      if (!threadId) {
        return null;
      }
      if (!force && loadedThreads.current[threadId]) {
        return threadId;
      }
      onDebug?.({
        id: `${Date.now()}-client-thread-resume`,
        timestamp: Date.now(),
        source: "client",
        label: "thread/resume",
        payload: { workspaceId, threadId },
      });
      try {
        const response =
          (await resumeThreadService(workspaceId, threadId)) as
            | Record<string, unknown>
            | null;
        onDebug?.({
          id: `${Date.now()}-server-thread-resume`,
          timestamp: Date.now(),
          source: "server",
          label: "thread/resume response",
          payload: response,
        });
        const result = (response?.result ?? response) as
          | Record<string, unknown>
          | null;
        const thread = (result?.thread ?? response?.thread ?? null) as
          | Record<string, unknown>
          | null;
        if (thread) {
          const items = buildItemsFromThread(thread);
          const localItems = itemsByThreadRef.current[threadId] ?? [];
          const mergedItems =
            items.length > 0 ? mergeThreadItems(items, localItems) : localItems;
          if (mergedItems.length > 0) {
            dispatch({ type: "setThreadItems", threadId, items: mergedItems });
          }
          dispatch({
            type: "markReviewing",
            threadId,
            isReviewing: isReviewingFromThread(thread),
          });
          const preview = asString(thread?.preview ?? "");
          if (preview) {
            const pirateFallback = pirateAgentFallbackLabel({
              threadId,
              workspaceId,
              workspaceName: workspaceDisplayName(workspaceId),
            });
            dispatch({
              type: "setThreadName",
              workspaceId,
              threadId,
              name: previewThreadName(preview, pirateFallback),
            });
          }
        }
        loadedThreads.current[threadId] = true;
        return threadId;
      } catch (error) {
        onDebug?.({
          id: `${Date.now()}-client-thread-resume-error`,
          timestamp: Date.now(),
          source: "error",
          label: "thread/resume error",
          payload: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    [onDebug, workspaceDisplayName],
  );

  const listThreadsForWorkspace = useCallback(
    async (workspace: WorkspaceInfo) => {
      dispatch({
        type: "setThreadListLoading",
        workspaceId: workspace.id,
        isLoading: true,
      });
      dispatch({
        type: "setThreadListError",
        workspaceId: workspace.id,
        error: null,
      });
      onDebug?.({
        id: `${Date.now()}-client-thread-list`,
        timestamp: Date.now(),
        source: "client",
        label: "thread/list",
        payload: { workspaceId: workspace.id, path: workspace.path },
      });
      try {
        const matchingThreads: Record<string, unknown>[] = [];
        const targetCount = 20;
        const pageSize = 20;
        let cursor: string | null = null;
        do {
          const response =
            (await listThreadsService(
            workspace.id,
            cursor,
            pageSize,
            )) as Record<string, unknown>;
          onDebug?.({
            id: `${Date.now()}-server-thread-list`,
            timestamp: Date.now(),
            source: "server",
            label: "thread/list response",
            payload: response,
          });
          const top = (response.result ?? response) as Record<string, unknown>;
          const nested = top.result;
          const result =
            !Array.isArray(top.data) &&
            !Array.isArray(top.threads) &&
            nested &&
            typeof nested === "object" &&
            !Array.isArray(nested)
              ? (nested as Record<string, unknown>)
              : top;
          const data = Array.isArray(result?.data)
            ? (result.data as Record<string, unknown>[])
            : Array.isArray(result?.threads)
              ? (result.threads as Record<string, unknown>[])
              : Array.isArray(response.threads)
                ? (response.threads as Record<string, unknown>[])
                : [];
          const rawCursor = result?.nextCursor ?? result?.next_cursor ?? result?.cursor ?? null;
          const nextCursor = typeof rawCursor === "string" && rawCursor.length > 0 ? rawCursor : null;
          if (nextCursor && nextCursor === cursor) {
            cursor = null;
            matchingThreads.push(
              ...data.filter((thread) => String(thread?.cwd ?? "") === workspace.path),
            );
            break;
          }
          matchingThreads.push(
            ...data.filter(
              (thread) => String(thread?.cwd ?? "") === workspace.path,
            ),
          );
          cursor = nextCursor;
        } while (cursor && matchingThreads.length < targetCount);

        const uniqueById = new Map<string, Record<string, unknown>>();
        matchingThreads.forEach((thread) => {
          const id = String(thread?.id ?? "");
          if (id && !uniqueById.has(id)) {
            uniqueById.set(id, thread);
          }
        });
        const uniqueThreads = Array.from(uniqueById.values());
        uniqueThreads.sort((a, b) => {
          const aCreated = Number(a?.createdAt ?? a?.created_at ?? 0);
          const bCreated = Number(b?.createdAt ?? b?.created_at ?? 0);
          return bCreated - aCreated;
        });
        const summaries = uniqueThreads
          .slice(0, targetCount)
          .map((thread) => {
            const id = String(thread?.id ?? "");
            const preview = asString(thread?.preview ?? "").trim();
            const fallbackName = pirateAgentFallbackLabel({
              threadId: id,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
            });
            const name =
              preview.length > 0 ? previewThreadName(preview, fallbackName) : fallbackName;
            const created = Number(
              thread?.createdAt ?? thread?.created_at ?? 0,
            );
            const updatedRaw =
              thread?.updatedAt ?? thread?.updated_at ?? null;
            const updated =
              (typeof updatedRaw === "number" || typeof updatedRaw === "string"
                ? Number(updatedRaw)
                : 0) || created || Date.now();
            return {
              id,
              name,
              updatedAt: updated || created || Date.now(),
              createdAt: created || undefined,
            };
          })
          .filter((entry) => entry.id);
        dispatch({
          type: "setThreads",
          workspaceId: workspace.id,
          threads: summaries,
        });
      } catch (error) {
        if (
          knownWorkspaceIdsRef &&
          !knownWorkspaceIdsRef.current.has(workspace.id)
        ) {
          // In-flight thread list after workspace removal — expected backend failure.
        } else {
          const message = error instanceof Error ? error.message : String(error);
          dispatch({
            type: "setThreadListError",
            workspaceId: workspace.id,
            error: message.trim() || "Could not load agents.",
          });
          onDebug?.({
            id: `${Date.now()}-client-thread-list-error`,
            timestamp: Date.now(),
            source: "error",
            label: "thread/list error",
            payload: message,
          });
        }
      } finally {
        dispatch({
          type: "setThreadListLoading",
          workspaceId: workspace.id,
          isLoading: false,
        });
      }
    },
    [knownWorkspaceIdsRef, onDebug],
  );

  const sendUserMessage = useCallback(
    async (text: string) => {
      if (!activeWorkspace || !text.trim()) {
        return;
      }
      let threadId = activeThreadId;
      let openError = "";
      try {
        if (!threadId) {
          threadId = await startThread();
          if (!threadId) {
            openError = "Could not open a thread for this message.";
          }
        } else if (!loadedThreads.current[threadId]) {
          await resumeThreadForWorkspace(activeWorkspace.id, threadId);
        }
      } catch (error) {
        openError = error instanceof Error ? error.message : String(error);
      }
      if (!threadId) {
        openError = openError || "Could not open a thread for this message.";
      }
      if (!threadId) {
        await message(openError.trim() || "Could not open a thread for this message.", {
          title: "Agent",
          kind: "error",
        });
        return;
      }
      if (openError) {
        const visibleThreadId = threadId;
        const messageText = text.trim();
        dispatch({
          type: "ensureThread",
          workspaceId: activeWorkspace.id,
          threadId: visibleThreadId,
          workspaceName: workspaceDisplayName(activeWorkspace.id),
        });
        dispatch({
          type: "setActiveThreadId",
          workspaceId: activeWorkspace.id,
          threadId: visibleThreadId,
        });
        dispatch({ type: "addUserMessage", threadId: visibleThreadId, text: messageText });
        dispatch({
          type: "setThreadName",
          workspaceId: activeWorkspace.id,
          threadId: visibleThreadId,
          name: previewThreadName(
            messageText,
            pirateAgentFallbackLabel({
              threadId: visibleThreadId,
              workspaceId: activeWorkspace.id,
              workspaceName: activeWorkspace.name,
            }),
          ),
        });
        dispatch({
          type: "addAssistantMessage",
          threadId: visibleThreadId,
          text: openError.trim() || "Could not open a thread for this message.",
        });
        return;
      }

      stoppedThreadsRef.current.delete(threadId);
      const messageText = text.trim();
      dispatch({ type: "addUserMessage", threadId, text: messageText });
      dispatch({
        type: "setThreadName",
        workspaceId: activeWorkspace.id,
        threadId,
        name: previewThreadName(
          messageText,
          pirateAgentFallbackLabel({
            threadId,
            workspaceId: activeWorkspace.id,
            workspaceName: activeWorkspace.name,
          }),
        ),
      });
      dispatch({ type: "markProcessing", threadId, isProcessing: true });
      try {
        void onMessageActivity?.();
      } catch {
        // Ignore refresh errors to avoid breaking the UI.
      }
      onDebug?.({
        id: `${Date.now()}-client-turn-start`,
        timestamp: Date.now(),
        source: "client",
        label: "turn/start",
        payload: {
          workspaceId: activeWorkspace.id,
          threadId,
          text: messageText,
          model,
        },
      });
      try {
        const response =
          (await sendUserMessageService(
          activeWorkspace.id,
          threadId,
          messageText,
          { model, accessMode },
          )) as Record<string, unknown>;
        onDebug?.({
          id: `${Date.now()}-server-turn-start`,
          timestamp: Date.now(),
          source: "server",
          label: "turn/start response",
          payload: response,
        });
        const serverThreadId =
          typeof response.threadId === "string" && response.threadId.length > 0
            ? response.threadId
            : threadId;
        if (serverThreadId !== threadId) {
          remapThread(activeWorkspace.id, threadId, serverThreadId);
        }
        const stopped =
          stopRequestedRef.current.has(threadId) ||
          stopRequestedRef.current.has(serverThreadId);
        stopRequestedRef.current.delete(threadId);
        stopRequestedRef.current.delete(serverThreadId);
        if (stopped) {
          stoppedThreadsRef.current.add(threadId);
          stoppedThreadsRef.current.add(serverThreadId);
          dispatch({ type: "markProcessing", threadId: serverThreadId, isProcessing: false });
          dispatch({ type: "setActiveTurnId", threadId: serverThreadId, turnId: null });
          const turnId = parseSendUserMessageTurnId(response);
          await interruptTurnService(
            activeWorkspace.id,
            serverThreadId,
            turnId ?? "",
          ).catch(() => undefined);
          return;
        }
        const turnId = parseSendUserMessageTurnId(response);
        if (turnId) {
          dispatch({ type: "setActiveTurnId", threadId: serverThreadId, turnId });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onDebug?.({
          id: `${Date.now()}-client-turn-start-error`,
          timestamp: Date.now(),
          source: "error",
          label: "turn/start error",
          payload: message,
        });
        stopRequestedRef.current.delete(threadId);
        dispatch({ type: "markProcessing", threadId, isProcessing: false });
        dispatch({
          type: "addAssistantMessage",
          threadId,
          text: message.trim() || "The message was not sent.",
        });
      }
    },
    [
      activeWorkspace,
      activeThreadId,
      accessMode,
      model,
      onDebug,
      onMessageActivity,
      startThread,
      resumeThreadForWorkspace,
      remapThread,
      workspaceDisplayName,
    ],
  );

  const interruptTurn = useCallback(async () => {
    if (!activeWorkspace || !activeThreadId) {
      return;
    }
    const activeTurnId = activeTurnIdRef.current[activeThreadId] ?? "";
    const isProcessing = threadStatusRef.current[activeThreadId]?.isProcessing ?? false;
    if (!activeTurnId && !isProcessing) {
      return;
    }
    stopRequestedRef.current.add(activeThreadId);
    stoppedThreadsRef.current.add(activeThreadId);
    dispatch({ type: "markProcessing", threadId: activeThreadId, isProcessing: false });
    dispatch({ type: "setActiveTurnId", threadId: activeThreadId, turnId: null });
    dispatch({
      type: "addAssistantMessage",
      threadId: activeThreadId,
      text: "Session stopped.",
    });
    onDebug?.({
      id: `${Date.now()}-client-turn-interrupt`,
      timestamp: Date.now(),
      source: "client",
      label: "turn/interrupt",
      payload: {
        workspaceId: activeWorkspace.id,
        threadId: activeThreadId,
        turnId: activeTurnId,
      },
    });
    try {
      const response = await interruptTurnService(
        activeWorkspace.id,
        activeThreadId,
        activeTurnId,
      );
      onDebug?.({
        id: `${Date.now()}-server-turn-interrupt`,
        timestamp: Date.now(),
        source: "server",
        label: "turn/interrupt response",
        payload: response,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stopRequestedRef.current.delete(activeThreadId);
      stoppedThreadsRef.current.delete(activeThreadId);
      dispatch({ type: "markProcessing", threadId: activeThreadId, isProcessing: true });
      if (activeTurnId) {
        dispatch({ type: "setActiveTurnId", threadId: activeThreadId, turnId: activeTurnId });
      }
      dispatch({
        type: "addAssistantMessage",
        threadId: activeThreadId,
        text: message.trim() || "Stop did not reach the agent.",
      });
      onDebug?.({
        id: `${Date.now()}-client-turn-interrupt-error`,
        timestamp: Date.now(),
        source: "error",
        label: "turn/interrupt error",
        payload: message,
      });
    }
  }, [activeThreadId, activeWorkspace, onDebug]);

  const startReview = useCallback(
    async (text: string) => {
      if (!text.trim()) {
        return;
      }
      const target = parseReviewTarget(text);
      const label = formatReviewLabel(target);
      const extra =
        target.type === "custom" && target.instructions.trim()
          ? `\n\n${target.instructions.trim()}`
          : "";
      await sendUserMessage(
        `Review ${label}. Read the diff for that target and report bugs, regressions, and missing tests.${extra}`,
      );
    },
    [sendUserMessage],
  );

  const handleApprovalDecision = useCallback(
    async (request: ApprovalRequest, decision: "accept" | "decline") => {
      if (approvalResponseInFlightRef.current) {
        return;
      }
      const fromParams = String(
        (request.params as Record<string, unknown>)?.threadId ??
          (request.params as Record<string, unknown>)?.thread_id ??
          "",
      ).trim();
      const targetThreadId = fromParams || (activeThreadId ?? "").trim();
      approvalResponseInFlightRef.current = true;
      try {
        if (!targetThreadId) {
          onDebug?.({
            id: `${Date.now()}-client-approval-missing-thread`,
            timestamp: Date.now(),
            source: "error",
            label: "approval/response missing thread",
            payload: { requestId: request.request_id, workspaceId: request.workspace_id },
          });
          return;
        }
        await respondToServerRequest(
          request.workspace_id,
          targetThreadId,
          request.request_id,
          decision,
        );
        dispatch({
          type: "removeApproval",
          requestId: request.request_id,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onDebug?.({
          id: `${Date.now()}-client-approval-response-error`,
          timestamp: Date.now(),
          source: "error",
          label: "approval/response error",
          payload: {
            requestId: request.request_id,
            decision,
            message,
          },
        });
        if (targetThreadId) {
          dispatch({
            type: "addAssistantMessage",
            threadId: targetThreadId,
            text: `Approval decision was not applied: ${message}`,
          });
        }
      } finally {
        approvalResponseInFlightRef.current = false;
      }
    },
    [activeThreadId, onDebug],
  );

  const setActiveThreadId = useCallback(
    (threadId: string | null, workspaceId?: string) => {
      const targetId = workspaceId ?? activeWorkspaceId;
      if (!targetId) {
        return;
      }
      dispatch({ type: "setActiveThreadId", workspaceId: targetId, threadId });
      if (threadId) {
        void resumeThreadForWorkspace(targetId, threadId, true).catch((error: unknown) => {
          const text = error instanceof Error ? error.message : String(error);
          dispatch({
            type: "addAssistantMessage",
            threadId,
            text: text.trim() || "Could not resume this agent.",
          });
        });
      }
    },
    [activeWorkspaceId, resumeThreadForWorkspace],
  );

  const removeThread = useCallback((workspaceId: string, threadId: string) => {
    dispatch({ type: "removeThread", workspaceId, threadId });
    (async () => {
      try {
        await archiveThreadService(workspaceId, threadId);
      } catch (error) {
        onDebug?.({
          id: `${Date.now()}-client-thread-archive-error`,
          timestamp: Date.now(),
          source: "error",
          label: "thread/archive error",
          payload: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  }, [onDebug]);

  const addLocalAssistantMessage = useCallback(
    (text: string) => {
      if (!activeThreadId || !text.trim()) {
        return;
      }
      dispatch({
        type: "addAssistantMessage",
        threadId: activeThreadId,
        text,
      });
    },
    [activeThreadId],
  );

  useEffect(() => {
    if (activeWorkspace?.connected) {
      void refreshAccountRateLimits(activeWorkspace.id);
    }
  }, [activeWorkspace?.connected, activeWorkspace?.id, refreshAccountRateLimits]);

  return {
    activeThreadId,
    setActiveThreadId,
    activeItems,
    activeThreadToolPaths,
    itemsByThread: state.itemsByThread,
    approvals: state.approvals,
    threadsByWorkspace: state.threadsByWorkspace,
    threadStatusById: state.threadStatusById,
    threadListLoadingByWorkspace: state.threadListLoadingByWorkspace,
    threadListErrorByWorkspace: state.threadListErrorByWorkspace,
    activeTurnIdByThread: state.activeTurnIdByThread,
    tokenUsageByThread: state.tokenUsageByThread,
    rateLimitsByWorkspace: state.rateLimitsByWorkspace,
    planByThread: state.planByThread,
    turnDiffByThread: state.turnDiffByThread,
    refreshAccountRateLimits,
    interruptTurn,
    removeThread,
    startThread,
    startThreadForWorkspace,
    listThreadsForWorkspace,
    sendUserMessage,
    startReview,
    handleApprovalDecision,
    addLocalAssistantMessage,
  };
}
