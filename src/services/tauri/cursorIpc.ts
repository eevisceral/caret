import { invoke } from "./tauriInvoke";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  DictationModelStatus,
  DictationSessionState,
  GitFileDiff,
  GitFileStatus,
  GitLogResponse,
  ReviewTarget,
  SlashCatalogItem,
  TerminalOpenResult,
  WorkspaceFileIndexEntry,
  WorkspaceInfo,
  WorkspaceSettings,
} from "../../types";
import { isMissingTauriInvokeError } from "./shared";

export async function pickWorkspacePath(): Promise<string | null> {
  const selection = await open({ directory: true, multiple: false });
  if (!selection || Array.isArray(selection)) {
    return null;
  }
  return selection;
}

/** Where the stored Cursor credential lives. Never carries the secret. */
export type CursorCredentialStatus = {
  configured: boolean;
  source: "keychain" | "legacySettings" | "environment" | "none";
};

/** Keychain-backed credential status. Missing Tauri bridge → unconfigured. */
export async function getCredentialStatus(): Promise<CursorCredentialStatus> {
  try {
    return await invoke<CursorCredentialStatus>("get_credential_status");
  } catch (error) {
    if (isMissingTauriInvokeError(error)) {
      return { configured: false, source: "none" };
    }
    throw error;
  }
}

/** Saves the Cursor API key into the Keychain (never into settings files). */
export async function setCursorCredential(secret: string): Promise<CursorCredentialStatus> {
  return await invoke<CursorCredentialStatus>("set_cursor_credential", { secret });
}

/** Removes the Keychain credential and any leftover legacy settings copy. */
export async function clearCursorCredential(): Promise<CursorCredentialStatus> {
  return await invoke<CursorCredentialStatus>("clear_cursor_credential");
}

/** Writes the redacted operator export (no credentials, no transcripts). */
export async function exportCaretData(): Promise<string | null> {
  const destination = await save({
    title: "Export Caret data",
    defaultPath: "caret-export.json",
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (!destination) return null;
  return await invoke<string>("export_caret_data", { destination });
}

export async function pickWorkspacePaths(): Promise<string[]> {
  const selection = await open({ directory: true, multiple: true });
  if (!selection) {
    return [];
  }
  return Array.isArray(selection) ? selection : [selection];
}

export async function pickImageFiles(): Promise<string[]> {
  const selection = await open({
    multiple: true,
    filters: [
      {
        name: "Images",
        extensions: [
          "png",
          "jpg",
          "jpeg",
          "gif",
          "webp",
          "bmp",
          "tiff",
          "tif",
          "heic",
          "heif",
        ],
      },
    ],
  });
  if (!selection) {
    return [];
  }
  return Array.isArray(selection) ? selection : [selection];
}

export async function listWorkspaces(): Promise<WorkspaceInfo[]> {
  try {
    return await invoke<WorkspaceInfo[]>("list_workspaces");
  } catch (error) {
    if (isMissingTauriInvokeError(error)) {
      // In non-Tauri environments (e.g., Electron/web previews), the invoke
      // bridge may be missing. Treat this as "no workspaces" instead of crashing.
      console.warn("Tauri invoke bridge unavailable; returning empty workspaces list.");
      return [];
    }
    throw error;
  }
}

export async function setMainWindowUrgency(active: boolean): Promise<void> {
  try {
    await invoke("set_main_window_urgency", { active });
  } catch (error) {
    if (isMissingTauriInvokeError(error)) {
      return;
    }
    throw error;
  }
}

export async function addWorkspace(
  path: string,
  cursorBin?: string | null,
): Promise<WorkspaceInfo[]> {
  return invoke<WorkspaceInfo[]>("add_workspace", {
    path,
    cursor_bin: cursorBin ?? null,
  });
}

/** Primary git repos only (`.git` dirs); see `list_git_roots` in `lib.rs`. */
export async function listGitRoots(
  workspaceId: string,
  depth: number,
): Promise<string[]> {
  return invoke<string[]>("list_git_roots", { workspaceId, depth });
}

/** Matches `check_auth_status` JSON in `lib.rs` (`authenticated`, `message`). */
export type CursorAuthStatusResult = {
  authenticated: boolean;
  message: string;
};

/** Matches `login_agent` / `logout_agent` JSON in `lib.rs` (`success`, `message`). */
export type CursorAuthActionResult = {
  success: boolean;
  message: string;
};

export async function checkAuthStatus(
  cursorBin?: string | null,
): Promise<CursorAuthStatusResult> {
  return invoke<CursorAuthStatusResult>("check_auth_status", {
    cursor_bin: cursorBin ?? null,
  });
}

export async function loginAgent(
  cursorBin?: string | null,
): Promise<CursorAuthActionResult> {
  return invoke<CursorAuthActionResult>("login_agent", {
    cursor_bin: cursorBin ?? null,
  });
}

export async function logoutAgent(
  cursorBin?: string | null,
): Promise<CursorAuthActionResult> {
  return invoke<CursorAuthActionResult>("logout_agent", {
    cursor_bin: cursorBin ?? null,
  });
}

export async function updateWorkspaceSettings(
  id: string,
  settings: WorkspaceSettings,
): Promise<WorkspaceInfo> {
  return invoke<WorkspaceInfo>("update_workspace_settings", { id, settings });
}

export async function removeWorkspace(
  id: string,
  options?: { cleanup?: boolean; discardChanges?: boolean },
): Promise<void> {
  return invoke("remove_workspace", {
    id,
    cleanup: options?.cleanup ?? null,
    discardChanges: options?.discardChanges ?? null,
  });
}

/** What removing this isolated checkout would delete or keep. */
export async function getIsolatedCleanupPreview(id: string) {
  return invoke<{
    registered: boolean;
    isLinkedWorktree: boolean;
    clean: boolean;
    branchAtBase: boolean;
    branchMerged: boolean;
    blockers: string[];
  }>("get_isolated_cleanup_preview", { id });
}

export async function connectWorkspace(id: string): Promise<void> {
  return invoke("connect_workspace", { id });
}

export async function startThread(workspaceId: string) {
  return invoke<any>("start_thread", { workspaceId });
}

export async function interruptTurn(
  workspaceId: string,
  threadId: string,
  turnId: string,
) {
  return invoke("turn_interrupt", { workspaceId, threadId, turnId });
}

export async function startReview(
  workspaceId: string,
  threadId: string,
  target: ReviewTarget,
  delivery?: "inline" | "detached",
) {
  const payload: Record<string, unknown> = { workspaceId, threadId, target };
  if (delivery) {
    payload.delivery = delivery;
  }
  return invoke("start_review", payload);
}

export async function respondToServerRequest(
  workspaceId: string,
  threadId: string,
  requestId: number | string,
  decision: "accept" | "decline",
) {
  return invoke("respond_to_server_request", {
    workspaceId,
    threadId,
    requestId,
    result: { decision },
  });
}

export async function respondToUserInputRequest(
  workspaceId: string,
  threadId: string,
  requestId: number | string,
  answers: Record<string, { answers: string[] }>,
) {
  return invoke("respond_to_server_request", {
    workspaceId,
    threadId,
    requestId,
    result: { answers },
  });
}

export async function getGitStatus(workspace_id: string): Promise<{
  branchName: string;
  files: GitFileStatus[];
  totalAdditions: number;
  totalDeletions: number;
  ahead?: number;
  behind?: number;
  hasUpstream?: boolean;
}> {
  return invoke("get_git_status", { workspaceId: workspace_id });
}

export async function getGitDiffs(workspace_id: string): Promise<GitFileDiff[]> {
  return invoke("get_git_diffs", { workspaceId: workspace_id });
}

export type GetGitLogOptions = {
  /** Max commits in this page (capped in Rust, default 40). */
  limit?: number;
  /** Number of commits to skip (older pages). */
  skip?: number;
};

export async function getGitLog(
  workspace_id: string,
  options: GetGitLogOptions = {},
): Promise<GitLogResponse> {
  const raw = await invoke<Record<string, unknown> & { entries?: unknown }>("get_git_log", {
    workspaceId: workspace_id,
    limit: options.limit ?? 40,
    skip: options.skip ?? 0,
  });
  const entries = Array.isArray(raw.entries) ? (raw.entries as GitLogResponse["entries"]) : [];
  const hasMore =
    typeof (raw as { hasMore?: unknown }).hasMore === "boolean"
      ? (raw as { hasMore: boolean }).hasMore
      : typeof (raw as { has_more?: unknown }).has_more === "boolean"
        ? (raw as { has_more: boolean }).has_more
        : false;
  return { entries, hasMore };
}

export async function getGitRemote(workspace_id: string): Promise<string | null> {
  return invoke("get_git_remote", { workspaceId: workspace_id });
}

export async function getModelList(workspaceId: string) {
  return invoke<any>("model_list", { workspaceId });
}

/** Matches `agent_about` JSON in Rust (`result.text` optional). */
export type AgentAboutResult = {
  result?: { text?: string };
};

export async function getAgentAbout(
  workspaceId: string,
): Promise<AgentAboutResult> {
  return invoke<AgentAboutResult>("agent_about", { workspaceId });
}

/** Matches `agent_cli_version` JSON in Rust. */
export type AgentCliVersionResult = {
  version: string;
};

export async function getAgentCliVersion(
  workspaceId: string,
): Promise<AgentCliVersionResult> {
  const raw = await invoke<unknown>("agent_cli_version", { workspaceId });
  if (
    raw != null &&
    typeof raw === "object" &&
    "version" in raw &&
    typeof (raw as { version: unknown }).version === "string"
  ) {
    return { version: String((raw as { version: string }).version).trim() };
  }
  throw new Error("Invalid agent_cli_version response");
}

/** Matches `agent_cli_update` JSON in Rust (`agent update`). */
export type AgentCliUpdateResult = {
  success: boolean;
  stdout: string;
  stderr: string;
};

export async function runAgentCliUpdate(
  workspaceId: string,
): Promise<AgentCliUpdateResult> {
  const raw = await invoke<unknown>("agent_cli_update", { workspaceId });
  if (
    raw != null &&
    typeof raw === "object" &&
    "success" in raw &&
    typeof (raw as { success: unknown }).success === "boolean"
  ) {
    const o = raw as {
      success: boolean;
      stdout?: unknown;
      stderr?: unknown;
    };
    return {
      success: o.success,
      stdout:
        typeof o.stdout === "string" ? o.stdout.trim() : String(o.stdout ?? ""),
      stderr:
        typeof o.stderr === "string" ? o.stderr.trim() : String(o.stderr ?? ""),
    };
  }
  throw new Error("Invalid agent_cli_update response");
}

export async function getAccountRateLimits(workspaceId: string) {
  return invoke<any>("account_rate_limits", { workspaceId });
}

export async function getSkillsList(workspaceId: string) {
  return invoke<any>("skills_list", { workspaceId });
}

export async function getWorkspaceSlashCatalog(
  workspaceId: string,
): Promise<{ items: SlashCatalogItem[] }> {
  const raw = await invoke<{ items: SlashCatalogItem[] }>(
    "workspace_slash_catalog",
    { workspaceId },
  );
  const items = Array.isArray(raw?.items) ? raw.items : [];
  return {
    items: items.map((row) => ({
      kind:
        row.kind === "rule" || row.kind === "command" || row.kind === "skill"
          ? row.kind
          : "command",
      id: String(row.id ?? ""),
      label: String(row.label ?? ""),
      description: row.description ? String(row.description) : undefined,
      insertText: String(row.insertText ?? ""),
      relativePath: row.relativePath ? String(row.relativePath) : undefined,
      scope:
        row.scope === "user" || row.scope === "workspace"
          ? row.scope
          : undefined,
    })),
  };
}

export async function getWorkspaceFileIndex(
  workspaceId: string,
): Promise<{ files: WorkspaceFileIndexEntry[]; truncated: boolean }> {
  try {
    const raw = await invoke<{
      files: WorkspaceFileIndexEntry[];
      truncated?: boolean;
    }>("workspace_file_index", { workspaceId });
    const files = Array.isArray(raw?.files) ? raw.files : [];
    return {
      files: files.map((row) => ({
        path: String(row.path ?? "").replace(/\\/g, "/"),
        name: String(row.name ?? ""),
      })),
      truncated: Boolean(raw?.truncated),
    };
  } catch (error) {
    if (isMissingTauriInvokeError(error)) {
      console.warn(
        "Tauri invoke bridge unavailable; returning empty workspace file index.",
      );
      return { files: [], truncated: false };
    }
    throw error;
  }
}

export async function listThreads(
  workspaceId: string,
  cursor?: string | null,
  limit?: number | null,
  sortKey?: "created_at" | "updated_at" | null,
) {
  return invoke<any>("list_threads", { workspaceId, cursor, limit, sortKey });
}

export async function resumeThread(workspaceId: string, threadId: string, includeHistory?: boolean) {
  return invoke<any>("resume_thread", {
    workspaceId,
    threadId,
    ...(includeHistory === undefined ? {} : { includeHistory }),
  });
}

export async function archiveThread(workspaceId: string, threadId: string) {
  return invoke<any>("archive_thread", { workspaceId, threadId });
}

// --- Cursor local shell: `src/components/GitDiffPanel` and Rust `lib.rs` command names
// (Upstream Codex used different identifiers like `commitGit` / `commit_git` — this app wires our handlers.)

export type GitActionResult = { success: boolean; commitId?: string };

export async function gitCommit(
  workspaceId: string,
  message: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_commit", { workspaceId, message });
}

export async function gitStage(
  workspaceId: string,
  paths: string[],
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_stage", { workspaceId, paths });
}

export async function gitUnstage(
  workspaceId: string,
  paths: string[],
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_unstage", { workspaceId, paths });
}

export async function gitDiscard(
  workspaceId: string,
  paths: string[],
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_discard", { workspaceId, paths });
}

export async function gitPublish(
  workspaceId: string,
  branch: string,
  remote?: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_publish", { workspaceId, branch, remote });
}

export async function gitSync(
  workspaceId: string,
  remote?: string,
  branch?: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_sync", { workspaceId, remote, branch });
}

export async function gitPush(
  workspaceId: string,
  remote?: string,
  branch?: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_push", { workspaceId, remote, branch });
}

export async function gitPull(
  workspaceId: string,
  remote?: string,
  branch?: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_pull", { workspaceId, remote, branch });
}

export async function gitFetch(
  workspaceId: string,
  remote?: string,
): Promise<GitActionResult> {
  return invoke<GitActionResult>("git_fetch", { workspaceId, remote });
}

export async function listGitLocalBranches(workspaceId: string): Promise<string[]> {
  return invoke<string[]>("list_git_local_branches", { workspaceId });
}

export async function gitCheckoutLocalBranch(
  workspaceId: string,
  branch: string,
): Promise<void> {
  await invoke("git_checkout_local_branch", { workspaceId, branch });
}

// --- Debug-panel PTY (`src-tauri/src/terminal.rs`)

export async function openTerminalSession(
  workspaceId: string,
  terminalId: string,
  cols: number,
  rows: number,
): Promise<TerminalOpenResult> {
  return invoke<TerminalOpenResult>("terminal_open", {
    workspaceId,
    terminalId,
    cols,
    rows,
  });
}

export async function writeTerminalSession(
  workspaceId: string,
  terminalId: string,
  data: string,
): Promise<void> {
  await invoke("terminal_write", { workspaceId, terminalId, data });
}

export async function resizeTerminalSession(
  workspaceId: string,
  terminalId: string,
  cols: number,
  rows: number,
): Promise<void> {
  await invoke("terminal_resize", { workspaceId, terminalId, cols, rows });
}

export async function closeTerminalSession(
  workspaceId: string,
  terminalId: string,
): Promise<void> {
  await invoke("terminal_close", { workspaceId, terminalId });
}

/** True when the app build targets mobile (e.g. terminal PTY is unavailable). */
export async function isMobileRuntime(): Promise<boolean> {
  return invoke<boolean>("is_mobile_runtime");
}

// --- Local Parakeet dictation (`src-tauri/src/dictation/`)

function withModelId(modelId?: string | null) {
  return modelId != null && modelId !== "" ? { modelId } : {};
}

export async function getDictationModelStatus(
  modelId?: string | null,
): Promise<DictationModelStatus> {
  return invoke<DictationModelStatus>("dictation_model_status", withModelId(modelId));
}

export async function downloadDictationModel(
  modelId?: string | null,
): Promise<DictationModelStatus> {
  return invoke<DictationModelStatus>("dictation_download_model", withModelId(modelId));
}

export async function cancelDictationDownload(
  modelId?: string | null,
): Promise<DictationModelStatus> {
  return invoke<DictationModelStatus>("dictation_cancel_download", withModelId(modelId));
}

export async function removeDictationModel(
  modelId?: string | null,
): Promise<DictationModelStatus> {
  return invoke<DictationModelStatus>("dictation_remove_model", withModelId(modelId));
}

export async function startDictation(
  preferredLanguage: string | null,
  modelId?: string | null,
): Promise<DictationSessionState> {
  return invoke<DictationSessionState>("dictation_start", {
    preferredLanguage,
    modelId: modelId ?? null,
  });
}

export async function requestDictationPermission(): Promise<boolean> {
  return invoke<boolean>("dictation_request_permission");
}

export async function stopDictation(): Promise<DictationSessionState> {
  return invoke<DictationSessionState>("dictation_stop");
}

export async function cancelDictation(): Promise<DictationSessionState> {
  return invoke<DictationSessionState>("dictation_cancel");
}

export type CandidateCheckRun = {
  id: number;
  headSha: string;
  name: string;
  status: string;
  conclusion: string | null;
};

export type CandidateCheckEvidence = {
  repository: string;
  observedAtMs: number;
  truncated: boolean;
  checks: CandidateCheckRun[];
};

export type WorkCandidate = {
  base: string;
  commit: string;
  acceptance: string;
  decision: { accepted: boolean; reviewer: string; rationale: string } | null;
  checks?: CandidateCheckEvidence | null;
};

export type WorkItemDetails = {
  id?: string;
  /** Current HEAD of the isolated checkout, when Caret knows it. */
  checkoutHead?: string | null;
  /** The goal this work item contributes evidence to. */
  goalId?: string | null;
  candidates?: WorkCandidate[];
  revision?: number;
  threadId: string;
  title: string;
  owner: string;
  acceptance: string;
};

export async function listWorkItems(workspaceId: string) {
  return invoke<WorkItemDetails[]>("list_work_items", { workspaceId });
}

/** Deletes the work item (with its candidates and decisions) for a thread. */
export async function deleteWorkItem(workspaceId: string, threadId: string): Promise<void> {
  await invoke("delete_work_item", { workspaceId, threadId });
}

export type AssignmentDispatch = {
  eventKey: string;
  revision: string;
  state:
    | { state: "queued" }
    | { state: "dispatched" }
    | { state: "resolved"; succeeded: boolean }
    | { state: "exhausted" };
  attempts: number;
  lastAttemptAtMs: number | null;
  workItemId: string | null;
  threadId: string | null;
  isolatedWorkspaceId: string | null;
  error: string | null;
  leaseExpiresMs: number | null;
};

export type AssignmentMemoryNote = {
  revision: number;
  text: string;
  author: string;
  atMs: number;
};

export type Assignment = {
  id: string;
  revision: number;
  name: string;
  workspaceId: string;
  goalId?: string | null;
  branch: string;
  workflowFilter: string;
  prompt: string;
  owner: string;
  acceptance: string;
  maxConcurrent: number;
  maxRetriesPerRevision: number;
  tokenBudget: number | null;
  paused: boolean;
  escalated: boolean;
  memory: AssignmentMemoryNote[];
  createdAtMs: number;
  updatedAtMs: number;
  dispatches: AssignmentDispatch[];
};

export type AssignmentInput = {
  id: string | null;
  revision: number | null;
  name: string;
  workspaceId: string;
  goalId?: string | null;
  branch: string;
  workflowFilter: string;
  prompt: string;
  owner: string;
  acceptance: string;
  maxConcurrent: number;
  maxRetriesPerRevision: number;
  tokenBudget: number | null;
};

export type SchedulerTickOutcome = {
  scheduled: string[];
  dispatched: string[];
  resolved: { eventKey: string; succeeded: boolean }[];
  exhausted: string[];
  notes: string[];
};

/** One entry of the outcome ledger (stats SSOT). */
export type OutcomeEvent = {
  id: string;
  key: string;
  kind:
    | "run_finished"
    | "run_failed"
    | "run_unknown"
    | "candidate_recorded"
    | "candidate_accepted"
    | "candidate_declined"
    | "checks_green"
    | "checks_red"
    | "assignment_dispatched"
    | "assignment_resolved"
    | "assignment_escalated"
    | "goal_completed";
  atMs: number;
  goalId?: string | null;
  workspaceId: string;
  threadId?: string | null;
  revision?: string | null;
  tokens?: number | null;
  note?: string | null;
};

export type GoalStatus = "active" | "completed" | "retired";

export type Goal = {
  id: string;
  revision: number;
  title: string;
  owner: string;
  outcome: string;
  workspaceId: string;
  minAccepted: number;
  budgetTokens: number | null;
  dependsOn: string[];
  status: GoalStatus;
  createdAtMs: number;
  updatedAtMs: number;
};

export type GoalInput = {
  id: string | null;
  revision: number | null;
  title: string;
  owner: string;
  outcome: string;
  workspaceId: string;
  minAccepted: number;
  budgetTokens: number | null;
  dependsOn: string[];
};

export type StuckReason = { threadId: string; reason: string };

export type GoalView = {
  goal: Goal;
  shipped: number;
  declined: number;
  tokens: number | null;
  stuck: StuckReason[];
  linkedWorkItems: number;
};

export type DepartmentView = {
  workspaceId: string;
  name: string;
  /** Designated bot-run department (operator set it in the context menu). */
  designated: boolean;
  shipped: number;
  stuck: number;
  openCandidates: number;
  escalatedAssignments: number;
  tokens: number | null;
  activeGoals: number;
};

export type Progression = {
  rank: string;
  nextRank: string | null;
  nextRequirement: string | null;
  evidence: Record<string, number>;
};

export type StrategySnapshot = {
  generatedAtMs: number;
  goals: GoalView[];
  departments: DepartmentView[];
  recentEvents: OutcomeEvent[];
  progression: Progression;
  unknownNotes: string[];
};

export async function listGoals(): Promise<Goal[]> {
  return await invoke<Goal[]>("list_goals");
}

export async function saveGoal(input: GoalInput): Promise<Goal> {
  return await invoke<Goal>("save_goal", { input });
}

export async function deleteGoal(id: string): Promise<void> {
  await invoke("delete_goal", { id });
}

export async function setGoalStatus(id: string, status: GoalStatus): Promise<Goal> {
  return await invoke<Goal>("set_goal_status", { id, status });
}

export async function getStrategySnapshot(): Promise<StrategySnapshot> {
  return await invoke<StrategySnapshot>("get_strategy_snapshot");
}

export async function exportGoalBriefing(goalId: string): Promise<string | null> {
  const destination = await save({
    title: "Export goal briefing",
    defaultPath: "goal-briefing.md",
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!destination) return null;
  return await invoke<string>("export_goal_briefing", { goalId, destination });
}

export async function listAssignments(): Promise<Assignment[]> {
  return await invoke<Assignment[]>("list_assignments");
}

export async function saveAssignment(input: AssignmentInput): Promise<Assignment> {
  return await invoke<Assignment>("save_assignment", { input });
}

export async function deleteAssignment(id: string): Promise<void> {
  await invoke("delete_assignment", { id });
}

export async function setAssignmentPaused(id: string, paused: boolean): Promise<Assignment> {
  return await invoke<Assignment>("set_assignment_paused", { id, paused });
}

export async function appendAssignmentMemory(
  id: string,
  expectedRevision: number,
  author: string,
  text: string,
): Promise<Assignment> {
  return await invoke<Assignment>("append_assignment_memory", {
    id, expectedRevision, author, text,
  });
}

export async function getSchedulerStatus(): Promise<Record<string, SchedulerTickOutcome>> {
  return await invoke<Record<string, SchedulerTickOutcome>>("get_scheduler_status");
}

export async function runAssignmentNow(id: string): Promise<SchedulerTickOutcome> {
  return await invoke<SchedulerTickOutcome>("run_assignment_now", { id });
}

export type ExternalAttempt = {
  id: string;
  workspaceId: string;
  revision: string;
  provider: string;
  note: string;
  recordedBy: string;
  recordedAtMs: number;
  workflow?: {
    repository: string;
    runId: number;
    attempt: number;
    status: string;
    conclusion: string | null;
    observedAtMs: number;
  };
};

export async function observeGitHubWorkflow(workspaceId: string, runId: string): Promise<ExternalAttempt> {
  return await invoke<ExternalAttempt>("observe_github_workflow", { workspaceId, runId });
}

export type ProviderCapabilities = {
  id: string;
  label: string;
  launch: string;
  stream: boolean;
  history: boolean;
  cancel: { supported: boolean; explanation: string | null };
  usage: string;
  evidence: string;
};

export async function listExternalAttempts(
  workspaceId: string,
): Promise<ExternalAttempt[]> {
  return await invoke<ExternalAttempt[]>("list_external_attempts", { workspaceId });
}

export async function recordExternalAttempt(input: {
  workspaceId: string;
  revision: string;
  provider: string;
  note: string;
  recordedBy: string;
}): Promise<ExternalAttempt> {
  return await invoke<ExternalAttempt>("record_external_attempt", { input });
}

export async function getProviderCapabilities(): Promise<ProviderCapabilities[]> {
  return await invoke<ProviderCapabilities[]>("get_provider_capabilities");
}

/** Per-workspace token usage. A missing workspace means unknown spend. */
export async function getUsageReport(): Promise<{
  workspaces: Record<
    string,
    { turns: number; totalTokens: number; inputTokens: number; outputTokens: number }
  >;
}> {
  return await invoke("get_usage_report");
}

export type ServiceIdentity = {
  id: string;
  label: string;
  kind: "human" | "service";
  revoked: boolean;
  scopes: string[];
};

export type ServiceStatus = {
  running: boolean;
  port: number | null;
  identities: ServiceIdentity[];
  workItems: number;
  auditEntries: number;
};

export async function setServiceClientCredential(url: string, token: string): Promise<void> {
  return await invoke<void>("set_service_client_credential", { url, token });
}

export async function clearServiceClientCredential(): Promise<void> {
  return await invoke<void>("clear_service_client_credential");
}

export async function startCaretService(port?: number): Promise<{
  running: boolean;
  port: number;
  adminToken: string | null;
  bind: string;
}> {
  return await invoke("start_caret_service", { port: port ?? null });
}

export async function stopCaretService(): Promise<void> {
  await invoke("stop_caret_service");
}

export async function getCaretServiceStatus(): Promise<ServiceStatus> {
  return await invoke<ServiceStatus>("get_caret_service_status");
}

export async function serviceCreateIdentity(
  label: string,
  kind: "human" | "service",
  scopes: string[],
): Promise<{ identity: ServiceIdentity; token: string }> {
  return await invoke("service_create_identity", { label, kind, scopes });
}

export async function serviceRevokeIdentity(id: string): Promise<void> {
  await invoke("service_revoke_identity", { id });
}

export type SharedWorkItem = {
  id: string;
  revision: number;
  title: string;
  owner: string;
  acceptance: string;
  decisions: { actor: string; commit: string; accepted: boolean; expired?: boolean }[];
};

export async function servicePullWorkItems(
  workspaceId: string,
): Promise<{ repository: string; items: SharedWorkItem[] }> {
  return await invoke("service_pull_work_items", { workspaceId });
}

export async function takeSharedWorkItem(id: string, expectedRevision: number): Promise<SharedWorkItem> {
  return await invoke("take_shared_work_item", { id, expectedRevision });
}

export async function pushDecisionToService(input: {
  workspaceId: string;
  threadId: string;
  revision: number;
  commit: string;
  accepted: boolean;
}): Promise<unknown> {
  return await invoke("push_decision_to_service", { input });
}

/** Fetches GitHub check runs for a commit and records them on the candidate. */
export function refreshCandidateChecks(
  workspaceId: string,
  threadId: string,
  revision: number,
  commit: string,
) {
  return invoke<WorkItemDetails>("refresh_candidate_checks", {
    workspaceId, threadId, revision, commit,
  });
}

export async function saveWorkItem(workspaceId: string, input: WorkItemDetails) {
  return invoke<WorkItemDetails>("save_work_item", { workspaceId, input });
}

export async function createIsolatedWorkspace(workspaceId: string) {
  return invoke<WorkspaceInfo>("create_isolated_workspace", { workspaceId });
}

export function updateWorkCandidate(
  workspaceId: string,
  threadId: string,
  revision: number,
  action: { action: "record" } | {
    action: "decide"; commit: string; reviewer: string; rationale: string; accepted: boolean;
  },
) {
  return invoke<WorkItemDetails>("update_work_candidate", { workspaceId, threadId, revision, action });
}

export function getWorkCandidateDiff(workspaceId: string, threadId: string, commit: string) {
  return invoke<{ patch: string; truncated: boolean; changedFiles: number }>(
    "get_work_candidate_diff", { workspaceId, threadId, commit },
  );
}

export function promoteWorkCandidate(workspaceId: string, threadId: string, revision: number, commit: string) {
  return invoke<string>("promote_work_candidate", { workspaceId, threadId, revision, commit });
}

export function getCandidateIntegrationTarget(workspaceId: string) {
  return invoke<{ branch: string; revision: string }>("get_candidate_integration_target", { workspaceId });
}

export function integrateWorkCandidate(
  workspaceId: string, threadId: string, revision: number, commit: string,
  target: { branch: string; revision: string },
) {
  return invoke<void>("integrate_work_candidate", {
    workspaceId, threadId, revision, commit,
    targetBranch: target.branch, targetRevision: target.revision,
  });
}
