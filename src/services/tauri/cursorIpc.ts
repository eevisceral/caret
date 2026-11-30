import { invoke } from "./tauriInvoke";
import { open } from "@tauri-apps/plugin-dialog";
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

export async function removeWorkspace(id: string): Promise<void> {
  return invoke("remove_workspace", { id });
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

export async function resumeThread(workspaceId: string, threadId: string) {
  return invoke<any>("resume_thread", { workspaceId, threadId });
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
