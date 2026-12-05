import { makeFlowNodeId } from "../../utils/commandMapLayout";
import type {
  ApprovalRequest,
  ConversationItem,
  ThreadSummary,
  ThreadStatus,
  TurnPlan,
  WorkspaceInfo,
} from "../../types";
import type {
  AgentUnitNodeData,
  CommandCenterTriageRow,
  EventLogEntry,
  EventLogSeverity,
  ThreadTriagePhase,
  UnitSituation,
} from "./commandCenterTypes";

/**
 * Activity age after which a connected workspace unit reads as stale (tunable; brief suggests ~45–90 min).
 */
export const UNIT_STALE_ACTIVITY_MS = 45 * 60 * 1000;

export type DeriveUnitSituationOptions = {
  /** For tests; defaults to `Date.now()`. */
  nowMs?: number;
};

/** True when the agent has in-flight model work and/or tool calls (maps to BUSY / open chest). */
export function agentUnitIsBusy(d: AgentUnitNodeData): boolean {
  if (d.isProcessing) {
    return true;
  }
  if (d.isReviewing) {
    return false;
  }
  return !d.outcome && d.activeToolCount > 0;
}

/** Derive primary situation for unit frame, minimap, and motion. */
export function deriveUnitSituation(
  d: AgentUnitNodeData,
  options?: DeriveUnitSituationOptions,
): UnitSituation {
  const nowMs = options?.nowMs ?? Date.now();
  if (!d.workspaceConnected) {
    return "offline";
  }
  if (d.hasApprovalPending) {
    return "attention";
  }
  if (d.outcome === "unknown") {
    return "offline";
  }
  if (d.outcome === "error" || d.transcriptLastItemFailed) {
    return "error";
  }
  if (agentUnitIsBusy(d)) {
    return "busy";
  }
  if (d.isReviewing) {
    return "review";
  }
  if (d.hasUnread) {
    return "unread";
  }
  if (nowMs - d.lastActivityMs >= UNIT_STALE_ACTIVITY_MS) {
    return "stale";
  }
  return "idle";
}

/** Higher = more urgent for aggregate workspace zone readout. */
export function workspaceSituationUrgency(s: UnitSituation): number {
  switch (s) {
    case "offline":
      return 100;
    case "attention":
      return 90;
    case "error":
      return 80;
    case "busy":
      return 50;
    case "review":
      return 45;
    case "unread":
      return 35;
    case "stale":
      return 25;
    case "idle":
      return 10;
  }
}

/**
 * Worst thread situation wins for the workspace deck (RTS-style triage).
 * Disconnected workspace is always offline; empty connected zone is idle.
 */
export function deriveWorkspaceZoneSituationFromThreads(
  workspaceConnected: boolean,
  threadSituations: UnitSituation[],
): UnitSituation {
  if (!workspaceConnected) {
    return "offline";
  }
  if (threadSituations.length === 0) {
    return "idle";
  }
  let best = threadSituations[0]!;
  let bestU = workspaceSituationUrgency(best);
  for (let i = 1; i < threadSituations.length; i++) {
    const s = threadSituations[i]!;
    const u = workspaceSituationUrgency(s);
    if (u > bestU) {
      bestU = u;
      best = s;
    }
  }
  return best;
}

export function lastConversationItemIndicatesFailure(items: ConversationItem[] | undefined): boolean {
  if (!items?.length) {
    return false;
  }
  const summary = logSummaryForConversationItem(items[items.length - 1]);
  return summary?.severity === "error";
}

/** Landmass footprint on the minimap — hex for reliable SVG fills across WebViews. */
export function minimapZoneFootprintColor(colorMode: "light" | "dark"): string {
  return colorMode === "dark" ? "#4a5d52" : "#8faa8a";
}

/** Minimap unit fill — hex only (OKLCH in SVG `<rect>` fills is unreliable in some WebViews). */
export function minimapColorForSituation(
  situation: UnitSituation,
  colorMode: "light" | "dark",
): string {
  const idle = colorMode === "dark" ? "#9a9a93" : "#6b6b78";
  switch (situation) {
    case "offline":
      return colorMode === "dark" ? "#7d7d8a" : "#8a8a96";
    case "attention":
      return "#d9a84a";
    case "error":
      return colorMode === "dark" ? "#c45c5c" : "#b04444";
    case "busy":
      return "#3d9a6b";
    case "review":
      return "#6b8ed9";
    case "unread":
      return colorMode === "dark" ? "#c9a85e" : "#a67c32";
    case "stale":
      return colorMode === "dark" ? "#7d786e" : "#9a958a";
    case "idle":
      return idle;
  }
}

/** Extra minimap CSS class (e.g. hard blink for attention; solid cue for error). */
export function minimapClassNameForSituation(situation: UnitSituation): string {
  switch (situation) {
    case "attention":
      return "cc-minimap-node--alert";
    case "error":
      return "cc-minimap-node--error";
    case "stale":
      return "cc-minimap-node--stale";
    default:
      return "";
  }
}

export function planProgressPercent(plan: TurnPlan | null | undefined): number | null {
  if (!plan?.steps?.length) {
    return null;
  }
  const total = plan.steps.length;
  const done = plan.steps.filter((s) => s.status === "completed").length;
  if (total === 0) {
    return null;
  }
  return Math.round((done / total) * 100);
}

/**
 * Human-readable current step for unit frames (1-based), or null when no plan steps.
 * Prefers first `inProgress` step, else first `pending`, else all completed → last step.
 */
export function planStepProgressLabel(plan: TurnPlan | null | undefined): string | null {
  if (!plan?.steps?.length) {
    return null;
  }
  const steps = plan.steps;
  const n = steps.length;
  const inProg = steps.findIndex((s) => s.status === "inProgress");
  if (inProg >= 0) {
    return `Step ${inProg + 1} of ${n}`;
  }
  const pending = steps.findIndex((s) => s.status === "pending");
  if (pending >= 0) {
    return `Step ${pending + 1} of ${n}`;
  }
  return `Step ${n} of ${n}`;
}

/** Thread id from approval params (camelCase or snake_case from app-server). */
export function approvalThreadId(request: ApprovalRequest): string | null {
  const p = request.params;
  const tid = p.threadId ?? p.thread_id;
  if (tid == null || tid === "") {
    return null;
  }
  return String(tid);
}

/** Pending approval for a specific thread (shared with Command Center map + triage rail). */
export function approvalForThread(
  approvals: ApprovalRequest[],
  workspaceId: string,
  threadId: string | null,
): ApprovalRequest | null {
  if (!threadId) {
    return null;
  }
  return (
    approvals.find((a) => {
      if (a.workspace_id !== workspaceId) {
        return false;
      }
      const p = a.params as Record<string, unknown>;
      const tid = String(p.threadId ?? p.thread_id ?? "");
      return tid === threadId;
    }) ?? null
  );
}

/**
 * Primary approval for the global attention queue: first item in array order (stable server
 * delivery order). Do not re-sort without an explicit timestamp on `ApprovalRequest`.
 */
export function resolvePrimaryApproval(approvals: ApprovalRequest[]): ApprovalRequest | null {
  return approvals.length > 0 ? approvals[0]! : null;
}

export type ResolveCommandApprovalTargetArgs = {
  approvals: ApprovalRequest[];
  selectedWorkspaceId: string | null;
  selectedThreadId: string | null;
};

/**
 * Approval that keyboard + primary Approve/Reject should target: selection's pending request if
 * any, otherwise the primary queue head so users are not blocked when focus is on another card.
 */
export function resolveCommandApprovalTarget(
  args: ResolveCommandApprovalTargetArgs,
): ApprovalRequest | null {
  const { approvals, selectedWorkspaceId, selectedThreadId } = args;
  if (!approvals.length) {
    return null;
  }
  if (selectedWorkspaceId && selectedThreadId) {
    const forSelection = approvals.find(
      (a) =>
        a.workspace_id === selectedWorkspaceId && approvalThreadId(a) === selectedThreadId,
    );
    if (forSelection) {
      return forSelection;
    }
  }
  return resolvePrimaryApproval(approvals);
}

/** Stable while a stream only extends text past the map and triage preview caps. */
export function threadSurfaceSignature(items: ConversationItem[] | undefined): string {
  if (!items?.length) {
    return "";
  }
  const last = items[items.length - 1];
  return [
    String(items.length),
    last?.id ?? "",
    last?.kind ?? "",
    lastPreviewFromItems(items),
    String(activeToolCountFromItems(items)),
    lastConversationItemIndicatesFailure(items) ? "1" : "0",
  ].join("\u0001");
}

export function lastPreviewFromItems(items: ConversationItem[] | undefined): string {
  if (!items?.length) {
    return "—";
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "message") {
      const raw = it.text;
      const head = raw.length > 200 ? raw.slice(0, 200) : raw;
      const t = head.trim().replace(/\s+/g, " ");
      return t.length > 72 ? `${t.slice(0, 69)}…` : t || "—";
    }
    if (it.kind === "tool") {
      const d = it.title || it.detail || it.toolType;
      return d.length > 72 ? `${d.slice(0, 69)}…` : d;
    }
  }
  return "—";
}

export function activeToolCountFromItems(items: ConversationItem[] | undefined): number {
  if (!items?.length) {
    return 0;
  }
  let count = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "tool") {
      break;
    }
    const st = it.status?.toLowerCase() ?? "";
    if (st === "completed" || st === "success" || st === "done") {
      break;
    }
    count++;
  }
  return count;
}

function clip(s: string, max: number): string {
  if (!s) {
    return "";
  }
  const hardCap = max * 4 + 64;
  const head = s.length > hardCap ? s.slice(0, hardCap) : s;
  const t = head.trim().replace(/\s+/g, " ");
  if (t.length <= max) {
    return t;
  }
  return `${t.slice(0, Math.max(0, max - 1))}…`;
}

function toolSeverity(status: string | undefined): EventLogSeverity {
  const st = status?.toLowerCase() ?? "";
  if (st === "completed" || st === "success" || st === "done") {
    return "success";
  }
  if (st === "failed" || st === "error" || st === "cancelled" || st === "canceled") {
    return "error";
  }
  if (st === "running" || st === "pending" || st === "in_progress" || st === "in progress") {
    return "warn";
  }
  return "info";
}

function logSummaryForConversationItem(
  last: ConversationItem,
): { message: string; severity: EventLogSeverity } | null {
  switch (last.kind) {
    case "tool":
      return {
        message: clip(last.title || last.detail || last.toolType, 96),
        severity: toolSeverity(last.status),
      };
    case "message":
      return {
        message: clip(last.text, 96) || "(message)",
        severity: "info",
      };
    case "userInput": {
      const q = last.questions[0];
      const head = q?.header || q?.question || "Response needed";
      return {
        message: clip(`Input · ${head}`, 96),
        severity: "warn",
      };
    }
    case "reasoning":
      return {
        message: clip(last.summary || "Reasoning", 96),
        severity: "info",
      };
    case "diff":
      return {
        message: clip(last.title || "Diff", 96),
        severity: last.status?.toLowerCase() === "failed" ? "error" : "info",
      };
    case "review":
      return {
        message: clip(last.text, 80) || (last.state === "completed" ? "Review complete" : "Review"),
        severity: last.state === "completed" ? "success" : "warn",
      };
    case "explore": {
      const label = last.entries[0]?.label;
      return {
        message: label ? clip(`Explore · ${label}`, 96) : `Explore · ${last.status}`,
        severity: last.status === "explored" ? "success" : "info",
      };
    }
    default:
      return null;
  }
}

/** One row per thread with recent activity, sorted newest first (by thread `updatedAt`). */
export function buildCommandCenterLogEntries(
  threads: ThreadSummary[],
  itemsByThread: Record<string, ConversationItem[]>,
  workspaceId: string,
  workspaceLabel: string,
): EventLogEntry[] {
  const out: EventLogEntry[] = [];
  for (const t of threads) {
    const items = itemsByThread[t.id] ?? [];
    const last = items[items.length - 1];
    if (!last) {
      continue;
    }
    const summary = logSummaryForConversationItem(last);
    if (!summary) {
      continue;
    }
    out.push({
      id: makeFlowNodeId(workspaceId, t.id),
      ts: t.updatedAt,
      workspaceId,
      workspaceLabel,
      threadId: t.id,
      threadLabel: t.name,
      message: summary.message,
      severity: summary.severity,
    });
  }
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

/** Global event log across all workspaces (composite row ids). */
export function buildGlobalCommandCenterLogEntries(
  workspaces: WorkspaceInfo[],
  threadsByWorkspace: Record<string, ThreadSummary[]>,
  itemsByThread: Record<string, ConversationItem[]>,
): EventLogEntry[] {
  const out: EventLogEntry[] = [];
  for (const w of workspaces) {
    const threads = threadsByWorkspace[w.id] ?? [];
    out.push(...buildCommandCenterLogEntries(threads, itemsByThread, w.id, w.name));
  }
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

/**
 * Command Center thread rail — mutually exclusive phase. Order: waiting → active → completed.
 * - waiting: approval/permission pending, or review session active
 * - active: model turn or in-flight tools
 * - completed: idle (includes disconnected workspace and “done for now” threads; may still hasError)
 */
export function deriveCommandCenterTriagePhase(args: {
  workspaceConnected: boolean;
  hasApprovalPending: boolean;
  isReviewing: boolean;
  isProcessing: boolean;
  activeToolCount: number;
}): ThreadTriagePhase {
  if (!args.workspaceConnected) {
    return "completed";
  }
  if (args.hasApprovalPending || args.isReviewing) {
    return "waiting";
  }
  if (args.isProcessing || args.activeToolCount > 0) {
    return "active";
  }
  return "completed";
}

export function buildCommandCenterTriageRow(
  thread: ThreadSummary,
  items: ConversationItem[],
  workspaceId: string,
  workspaceLabel: string,
  workspaceConnected: boolean,
  st: ThreadStatus | undefined,
  approvals: ApprovalRequest[],
): CommandCenterTriageRow {
  const hasApprovalPending = approvalForThread(approvals, workspaceId, thread.id) != null;
  const isReviewing = st?.isReviewing ?? false;
  const isProcessing = st?.isProcessing ?? false;
  const activeToolCount = st?.outcome ? 0 : activeToolCountFromItems(items);
  const phase = deriveCommandCenterTriagePhase({
    workspaceConnected,
    hasApprovalPending,
    isReviewing,
    isProcessing,
    activeToolCount,
  });
  const last = items[items.length - 1];
  const summary = last ? logSummaryForConversationItem(last) : null;
  const hasError = st?.outcome === "error" || lastConversationItemIndicatesFailure(items);
  const previewMessage = summary?.message ?? lastPreviewFromItems(items);
  const errorDetail = hasError && summary ? summary.message : undefined;

  return {
    id: makeFlowNodeId(workspaceId, thread.id),
    ts: thread.updatedAt,
    workspaceId,
    workspaceLabel,
    threadId: thread.id,
    threadLabel: thread.name,
    phase,
    outcome: st?.outcome,
    previewMessage,
    hasError,
    errorDetail,
    workspaceConnected,
  };
}

export function buildGlobalCommandCenterTriageRows(
  workspaces: WorkspaceInfo[],
  threadsByWorkspace: Record<string, ThreadSummary[]>,
  itemsByThread: Record<string, ConversationItem[]>,
  threadStatusById: Record<string, ThreadStatus>,
  approvals: ApprovalRequest[],
): CommandCenterTriageRow[] {
  const out: CommandCenterTriageRow[] = [];
  for (const w of workspaces) {
    const threads = threadsByWorkspace[w.id] ?? [];
    for (const t of threads) {
      const items = itemsByThread[t.id] ?? [];
      out.push(
        buildCommandCenterTriageRow(
          t,
          items,
          w.id,
          w.name,
          w.connected,
          threadStatusById[t.id],
          approvals,
        ),
      );
    }
  }
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

export type RecentEventLogEntriesOptions = {
  nowMs?: number;
  maxAgeMs?: number;
  limit?: number;
};

/**
 * Recent scorefeed rows for map-overlay mode.
 * Keeps newest-first ordering and limits to a small visible stack.
 */
export function recentEventLogEntries(
  entries: EventLogEntry[],
  options?: RecentEventLogEntriesOptions,
): EventLogEntry[] {
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? 15_000;
  const limit = options?.limit ?? 5;
  return entries.filter((entry) => nowMs - entry.ts <= maxAgeMs).slice(0, limit);
}

const TRIAGE_SCOREFEED_PRI: Record<ThreadTriagePhase, number> = {
  waiting: 0,
  active: 1,
  completed: 2,
};

/**
 * Collapsed log: prefer threads that need the human, then running work, else recent completed.
 */
export function recentCommandCenterTriageRows(
  rows: CommandCenterTriageRow[],
  options?: RecentEventLogEntriesOptions,
): CommandCenterTriageRow[] {
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? 15_000;
  const limit = options?.limit ?? 5;
  const fresh = rows.filter((r) => nowMs - r.ts <= maxAgeMs);
  fresh.sort((a, b) => {
    const pa = TRIAGE_SCOREFEED_PRI[a.phase];
    const pb = TRIAGE_SCOREFEED_PRI[b.phase];
    if (pa !== pb) {
      return pa - pb;
    }
    return b.ts - a.ts;
  });
  return fresh.slice(0, limit);
}
