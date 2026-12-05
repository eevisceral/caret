import { WorkItemEditor } from "./components/WorkItemEditor";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message } from "@tauri-apps/plugin-dialog";
import "./styles/tw.css";
import "./styles/base.css";
import "./styles/themes.css";
import "./styles/buttons.css";
import "./styles/sidebar.css";
import "./styles/main.css";
import "./styles/map-onboarding.css";
import "./styles/messages.css";
import "./styles/approval-toasts.css";
import "./styles/composer.css";
import "./styles/diff.css";
import "./styles/diff-viewer.css";
import "./styles/debug.css";
import "./styles/terminal.css";
import "./styles/command-center.css";
import "./styles/about.css";
import { Messages } from "./components/Messages";
import { ApprovalToasts } from "./components/ApprovalToasts";
import { Composer, type ComposerThreadPicker } from "./components/Composer";
import type { DebugViewMode } from "./components/DebugPanel";
import { GitDiffPanel } from "./components/GitDiffPanel";
const DebugPanel = lazy(() =>
  import("./components/DebugPanel").then((m) => ({ default: m.DebugPanel })),
);
import { AboutView } from "./components/AboutView";
import { CommandCenterView } from "./components/command-center/CommandCenterView";
import { FeedbackLayer } from "./components/command-center/feedback/FeedbackLayer";
import { useFeedbackEvents } from "./components/command-center/feedback/useFeedbackEvents";
import type { FeedbackStrength } from "./components/command-center/feedback/feedbackTiers";

// Overlay panels are code-split: they mount on demand and never block the
// map's first paint (optimize: route-based lazy loading).
const AssignmentsPanel = lazy(() =>
  import("./components/command-center/AssignmentsPanel").then((m) => ({
    default: m.AssignmentsPanel,
  })),
);
const TeamServicePanel = lazy(() =>
  import("./components/command-center/TeamServicePanel").then((m) => ({
    default: m.TeamServicePanel,
  })),
);
const BoardPanel = lazy(() =>
  import("./components/command-center/BoardPanel").then(({ BoardPanel }) => ({ default: BoardPanel })),
);
const CloudAgentsPanel = lazy(() =>
  import("./components/command-center/CloudAgentsPanel").then(({ CloudAgentsPanel }) => ({
    default: CloudAgentsPanel,
  })),
);
const StrategyHud = lazy(() =>
  import("./components/command-center/StrategyHud").then((m) => ({
    default: m.StrategyHud,
  })),
);
import { useGoalBanner } from "./hooks/useGoalBanner";
import { deriveGoalBanner } from "./components/command-center/goalBanner";
import { MissionStrip } from "./components/command-center/MissionStrip";
import {
  readMissionDismissed,
  writeMissionDismissed,
} from "./components/command-center/missionModel";
import { useFeedbackReloaded } from "./hooks/useFeedbackReloaded";
import { useScreenStack } from "./hooks/useScreenStack";
import { useAssignmentDigests } from "./hooks/useAssignmentDigests";
import { listAssignments, type Assignment, type WorkItemDetails } from "./services/tauri";
import {
  MapOnboardingCoach,
  readDeckFirstRunDone,
  writeDeckFirstRunDone,
  type OnboardingLayoutHint,
} from "./components/command-center/MapOnboardingCoach";
import { sortWorkspacesForMap } from "./utils/commandMapLayout";
import { useWorkspaces } from "./hooks/useWorkspaces";
import { useThreads } from "./hooks/useThreads";
import { useGitStatus } from "./hooks/useGitStatus";
import { useGitLog } from "./hooks/useGitLog";
import { useGitRemote } from "./hooks/useGitRemote";
import { useModels } from "./hooks/useModels";
import { useWorkspaceSlashCatalog } from "./hooks/useWorkspaceSlashCatalog";
import { useWorkspaceFileIndex } from "./hooks/useWorkspaceFileIndex";
import { useDebugLog } from "./hooks/useDebugLog";
import {
  isAltMetaCommandHotkeySuppressedTarget,
  isCommandCenterHotkeySuppressedTarget,
} from "./hooks/useCommandCenterHotkeys";
import { useWorkspaceRefreshOnFocus } from "./hooks/useWorkspaceRefreshOnFocus";
import { useMapFirstThreadDock } from "./hooks/useMapFirstThreadDock";
import { useWorkspaceRestore } from "./hooks/useWorkspaceRestore";
import { usePendingApprovalWindowUrgency } from "./hooks/usePendingApprovalWindowUrgency";
import { usePendingApprovalDesktopNotify } from "./hooks/usePendingApprovalDesktopNotify";
import { useAppSettingsTheme } from "./hooks/useAppSettingsTheme";
import { useResolvedDataTheme } from "./hooks/useResolvedDataTheme";
import type {
  AccessMode,
  DictationEvent,
  DictationModelStatus,
  DictationSessionState,
  QueuedMessage,
  WorkspaceInfo,
  WorkspaceSettings,
} from "./types";
import { useDictationToggleKey } from "./hooks/useDictationToggleKey";
import { useDictationTauriEvents } from "./hooks/useDictationTauriEvents";
import {
  createIsolatedWorkspace,
  getIsolatedCleanupPreview,
  cancelDictation,
  clearCursorCredential,
  getAgentCliVersion,
  getCredentialStatus,
  getDictationModelStatus,
  gitCheckoutLocalBranch,
  listGitLocalBranches,
  listWorkItems,
  removeDictationModel,
  runAgentCliUpdate,
  setCursorCredential,
  startDictation,
  stopDictation,
  type BoardThread,
} from "./services/tauri";
function useWindowLabel() {
  const [label, setLabel] = useState("main");
  useEffect(() => {
    try {
      const window = getCurrentWindow();
      setLabel(window.label ?? "main");
    } catch {
      setLabel("main");
    }
  }, []);
  return label;
}

const TREE_PANEL_EXPANDED_KEY = "caret.cc.treePanelExpanded.v1";

/** Min ms between direct thread-activity `getGitStatus` calls (keeps Tauri/IPC from streaming storms). */
const GIT_STATUS_THREAD_ACTIVITY_MIN_MS = 2_500;
/** If under the cap, one debounced `getGitStatus` after activity settles (keeps end-of-burst diffs fresh). */
const GIT_STATUS_THREAD_ACTIVITY_TRAIL_DEBOUNCE_MS = 600;

function readTreePanelOpen(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  try {
    const v = localStorage.getItem(TREE_PANEL_EXPANDED_KEY);
    if (v === null) {
      return true;
    }
    return v === "1";
  } catch {
    return true;
  }
}

function CursorAppShell() {
  const [treePanelOpen, setTreePanelOpen] = useState(readTreePanelOpen);
  const [threadDockCollapsed, setThreadDockCollapsed] = useMapFirstThreadDock();
  const threadDockRef = useRef<HTMLDivElement>(null);
  const focusThreadDockAfterExpandRef = useRef(false);
  const provisionalThreadIdsRef = useRef<Set<string>>(new Set());
  const [gitPanelMode, setGitPanelMode] = useState<"diff" | "log">("diff");
  const [gitSelectedFilePath, setGitSelectedFilePath] = useState<string | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>("current");
  const [queuedByThread, setQueuedByThread] = useState<
    Record<string, QueuedMessage[]>
  >({});
  const [prefillDraft, setPrefillDraft] = useState<QueuedMessage | null>(null);
  const [flushingByThread, setFlushingByThread] = useState<Record<string, boolean>>(
    {},
  );
  const {
    debugOpen,
    setDebugOpen,
    debugEntries,
    hasDebugAlerts,
    addDebugEntry,
    handleCopyDebug,
    clearDebugEntries,
  } = useDebugLog();

  const [debugViewMode, setDebugViewMode] = useState<DebugViewMode>("terminal");

  const hideDebugPanel = useCallback(() => setDebugOpen(false), [setDebugOpen]);

  /** After the first open, keep the lazy debug strip mounted so hiding does not tear down PTYs. */
  const [debugShellMounted, setDebugShellMounted] = useState(false);
  useEffect(() => {
    if (debugOpen) {
      setDebugShellMounted(true);
    }
  }, [debugOpen]);

  const { themePreference, setThemePreference, appSettings, applyAppSettingsPatch, settingsReady } =
    useAppSettingsTheme();
  const resolvedDataTheme = useResolvedDataTheme(themePreference);

  // Screen stack (game-ui-ux discipline): overlays push/pop; the top owns
  // input and focus; Escape pops.
  const screens = useScreenStack();

  // Feedback tiers (game-loop-roadmap §6C): strength is a user setting with
  // the OS reduced-motion preference as the floor.
  const feedbackStrength: FeedbackStrength =
    appSettings?.feedbackStrength === "reduced" || appSettings?.feedbackStrength === "off"
      ? appSettings.feedbackStrength
      : "full";
  useFeedbackEvents(feedbackStrength);
  
  const goalBanner = useGoalBanner(true);
  const goalBannerView = deriveGoalBanner(goalBanner);

  // Mission strip (tutorial level): state-driven, dismissed forever via
  // localStorage, resumable from the palette.

  // The Cursor credential lives in the Keychain; the renderer only learns
  // whether one is configured, never the secret itself.
  const [credentialConfigured, setCredentialConfigured] = useState(false);
  const refreshCredentialStatus = useCallback(async () => {
    try {
      setCredentialConfigured((await getCredentialStatus()).configured);
    } catch (error) {
      console.warn("Credential status unavailable.", { error });
    }
  }, []);
  useEffect(() => {
    void refreshCredentialStatus();
  }, [refreshCredentialStatus]);

  const [dictationUiState, setDictationUiState] = useState<DictationSessionState>("idle");
  const [dictationInputLevel, setDictationInputLevel] = useState(0);
  const [dictationInsert, setDictationInsert] = useState<{
    key: number;
    text: string;
  } | null>(null);
  const [dictationModelStatus, setDictationModelStatus] = useState<DictationModelStatus | null>(
    null,
  );
  const [dictationModelStatusLoading, setDictationModelStatusLoading] = useState(false);
  const [agentCliVersionLabel, setAgentCliVersionLabel] = useState("—");
  const [agentCliVersionLoading, setAgentCliVersionLoading] = useState(false);
  const [agentCliUpdateRunning, setAgentCliUpdateRunning] = useState(false);
  const [agentCliUpdateFeedback, setAgentCliUpdateFeedback] = useState<string | null>(
    null,
  );

  const refreshDictationModelStatus = useCallback(async () => {
    if (!settingsReady || !appSettings) {
      return;
    }
    setDictationModelStatusLoading(true);
    const mid =
      appSettings.dictationModelId && appSettings.dictationModelId.trim() !== ""
        ? appSettings.dictationModelId.trim()
        : null;
    try {
      const s = await getDictationModelStatus(mid);
      setDictationModelStatus(s);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setDictationModelStatus({
        state: "error",
        modelId: mid ?? "",
        error: text.trim() || "Could not read the dictation model.",
      });
      addDebugEntry({
        id: `${Date.now()}-dictation-status`,
        timestamp: Date.now(),
        source: "error",
        label: "dictation/model_status",
        payload: text,
      });
    } finally {
      setDictationModelStatusLoading(false);
    }
  }, [appSettings, addDebugEntry, settingsReady]);

  const onDictationTauriEvent = useCallback(
    (ev: DictationEvent) => {
      if (ev.type === "state") {
        setDictationUiState(ev.state);
        if (ev.state !== "listening") {
          setDictationInputLevel(0);
        }
        return;
      }
      if (ev.type === "level") {
        if (Number.isFinite(ev.value)) {
          setDictationInputLevel(Math.max(0, Math.min(1, ev.value)));
        }
        return;
      }
      if (ev.type === "transcript") {
        setDictationInsert({ key: Date.now(), text: ev.text });
        return;
      }
      if (ev.type === "error") {
        addDebugEntry({
          id: `${Date.now()}-dictation-error`,
          timestamp: Date.now(),
          source: "error",
          label: "dictation",
          payload: ev.message,
        });
        return;
      }
      if (ev.type === "canceled") {
        return;
      }
    },
    [addDebugEntry],
  );

  useDictationTauriEvents({
    enabled: settingsReady,
    onEvent: onDictationTauriEvent,
  });

  const handleDictationStart = useCallback(async () => {
    if (!appSettings) {
      return;
    }
    if (dictationUiState !== "idle") {
      return;
    }
    if (
      dictationModelStatus &&
      !dictationModelStatusLoading &&
      (dictationModelStatus.state === "missing" || dictationModelStatus.state === "error")
    ) {
      return;
    }
    const mid =
      appSettings.dictationModelId && appSettings.dictationModelId.trim() !== ""
        ? appSettings.dictationModelId
        : null;
    try {
      await startDictation(
        appSettings.dictationPreferredLanguage ?? null,
        mid,
      );
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      addDebugEntry({
        id: `${Date.now()}-dictation-start`,
        timestamp: Date.now(),
        source: "error",
        label: "dictation/start",
        payload: text,
      });
      await message(text.trim().slice(0, 500) || "Dictation did not start.", {
        title: "Dictation",
        kind: "error",
      });
    }
  }, [
    appSettings,
    addDebugEntry,
    dictationModelStatus,
    dictationModelStatusLoading,
    dictationUiState,
  ]);

  const handleDictationStop = useCallback(async () => {
    if (dictationUiState !== "listening") {
      return;
    }
    try {
      await stopDictation();
    } catch (e) {
      addDebugEntry({
        id: `${Date.now()}-dictation-stop`,
        timestamp: Date.now(),
        source: "error",
        label: "dictation/stop",
        payload: e instanceof Error ? e.message : String(e),
      });
    }
  }, [addDebugEntry, dictationUiState]);

  const handleDictationCancel = useCallback(async () => {
    if (dictationUiState !== "listening") {
      return;
    }
    try {
      await cancelDictation();
    } catch (e) {
      addDebugEntry({
        id: `${Date.now()}-dictation-cancel`,
        timestamp: Date.now(),
        source: "error",
        label: "dictation/cancel",
        payload: e instanceof Error ? e.message : String(e),
      });
    }
  }, [addDebugEntry, dictationUiState]);

  const handleDictationSettingsPatch = useCallback(
    async (patch: {
      dictationModelId?: string;
      dictationPreferredLanguage?: string | null;
    }) => {
      const saved = await applyAppSettingsPatch(patch);
      if (saved) {
        void refreshDictationModelStatus();
      }
    },
    [applyAppSettingsPatch, refreshDictationModelStatus],
  );

  const handleRemoveDictationModel = useCallback(async () => {
    if (!appSettings) {
      return;
    }
    const mid =
      appSettings.dictationModelId && appSettings.dictationModelId.trim() !== ""
        ? appSettings.dictationModelId.trim()
        : null;
    try {
      const s = await removeDictationModel(mid);
      setDictationModelStatus(s);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      addDebugEntry({
        id: `${Date.now()}-dictation-remove`,
        timestamp: Date.now(),
        source: "error",
        label: "dictation/remove",
        payload: text,
      });
      await message(text.trim().slice(0, 500) || "Could not remove the dictation model.", {
        title: "Dictation",
        kind: "error",
      });
    }
  }, [addDebugEntry, appSettings]);

  useDictationToggleKey({
    when: settingsReady,
    sessionState: dictationUiState,
    onStart: handleDictationStart,
    onStop: handleDictationStop,
    onCancel: handleDictationCancel,
  });

  const {
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    setActiveWorkspaceId,
    addWorkspace,
    connectWorkspace,
    markWorkspaceConnected,
    markWorkspacesDisconnected,
    markWorkspaceSessionReady,
    removeWorkspace,
    updateWorkspaceSettings,
    hasLoaded,
    workspaceLoadError,
    refreshWorkspaces,
  } = useWorkspaces({ onDebug: addDebugEntry });

  /**
   * **⌘/Ctrl+T** — toggle the debug strip (open to Terminal from closed, or close when open).
   * **⌥⌘/Alt+Ctrl+T** — open if needed, toggle Terminal ↔ Log (`event.code` for reliable Option+letter
   * on macOS). **T** avoids **⌘M**, which the system uses for **minimize window**.
   * Closing the strip uses `isAltMeta…` so it still works with focus in the in-app terminal, while
   * text fields match other deck hotkeys and stay non-interruptible.
   */
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (!hasLoaded) {
        return;
      }
      if (ev.repeat) {
        return;
      }
      const mod = ev.metaKey || ev.ctrlKey;
      if (!mod) {
        return;
      }
      const keyLower = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      const isCodeOrKey = (code: string, ch: string) =>
        ev.code === code || (ev.code === "" && keyLower === ch);
      if (!isCodeOrKey("KeyT", "t")) {
        return;
      }
      const el = ev.target;
      if (el instanceof Element && el.closest("[data-caret-command-palette]")) {
        return;
      }
      const alt = ev.altKey;
      if (alt) {
        if (isAltMetaCommandHotkeySuppressedTarget(ev.target)) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        setDebugOpen(true);
        setDebugViewMode((v) => (v === "terminal" ? "log" : "terminal"));
        return;
      }
      if (isAltMetaCommandHotkeySuppressedTarget(ev.target)) {
        return;
      }
      if (!debugOpen && isCommandCenterHotkeySuppressedTarget(ev.target)) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (debugOpen) {
        setDebugOpen(false);
      } else {
        setDebugOpen(true);
        setDebugViewMode("terminal");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [debugOpen, hasLoaded, setDebugOpen]);

  useEffect(() => {
    if (!activeWorkspaceId) {
      setAgentCliVersionLabel("—");
      setAgentCliVersionLoading(false);
      setAgentCliUpdateFeedback(null);
      return;
    }
    let cancelled = false;
    setAgentCliVersionLoading(true);
    void getAgentCliVersion(activeWorkspaceId)
      .then((r) => {
        if (!cancelled) {
          const v = r.version.trim();
          setAgentCliVersionLabel(v.length > 0 ? v : "—");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAgentCliVersionLabel("—");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAgentCliVersionLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId]);

  const handleAgentCliUpdate = useCallback(async () => {
    if (!activeWorkspaceId) {
      return;
    }
    setAgentCliUpdateRunning(true);
    setAgentCliUpdateFeedback(null);
    try {
      const r = await runAgentCliUpdate(activeWorkspaceId);
      const summary = r.success
        ? r.stdout.trim() || "Update finished."
        : r.stderr.trim() || r.stdout.trim() || "Update failed.";
      const clipped =
        summary.length > 280 ? `${summary.slice(0, 277)}…` : summary;
      setAgentCliUpdateFeedback(clipped);
      const v = await getAgentCliVersion(activeWorkspaceId);
      const vt = v.version.trim();
      setAgentCliVersionLabel(vt.length > 0 ? vt : "—");
    } catch (e) {
      setAgentCliUpdateFeedback(
        e instanceof Error ? e.message : "Update failed.",
      );
    } finally {
      setAgentCliUpdateRunning(false);
    }
  }, [activeWorkspaceId]);

  const { status: gitStatus, refresh: refreshGitStatus } = useGitStatus(
    activeWorkspace,
    treePanelOpen,
  );

  useEffect(() => {
    setGitSelectedFilePath(null);
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!gitSelectedFilePath) {
      return;
    }
    if (!gitStatus.files.some((f) => f.path === gitSelectedFilePath)) {
      setGitSelectedFilePath(null);
    }
  }, [gitStatus.files, gitSelectedFilePath]);

  const knownWorkspaceIdsRef = useRef<Set<string>>(new Set());
  knownWorkspaceIdsRef.current = new Set(workspaces.map((w) => w.id));

  const gitLogEnabled =
    Boolean(activeWorkspace) && treePanelOpen && gitPanelMode === "log";
  const {
    entries: gitLogEntries,
    hasMore: gitLogHasMore,
    isLoading: gitLogLoading,
    isLoadingMore: gitLogLoadingMore,
    error: gitLogError,
    refresh: refreshGitLog,
    loadMore: loadMoreGitLog,
  } = useGitLog(activeWorkspace, gitLogEnabled);

  const lastGitStatusThreadActivityMsRef = useRef(0);
  const gitStatusActivityTrailingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearGitStatusThreadActivityTrailing = useCallback(() => {
    if (gitStatusActivityTrailingRef.current != null) {
      clearTimeout(gitStatusActivityTrailingRef.current);
      gitStatusActivityTrailingRef.current = null;
    }
  }, []);

  useEffect(() => {
    lastGitStatusThreadActivityMsRef.current = 0;
    clearGitStatusThreadActivityTrailing();
  }, [activeWorkspaceId, treePanelOpen, clearGitStatusThreadActivityTrailing]);

  useEffect(() => () => clearGitStatusThreadActivityTrailing(), [clearGitStatusThreadActivityTrailing]);

  /**
   * `useThreads` calls `onMessageActivity` on many app-server events (e.g. every
   * `commandExecution/outputDelta` / `fileChange/outputDelta` chunk). Without a
   * floor, that would invoke `getGitStatus` at event frequency and peg CPU/IPC
   * for long runs with the tree panel open. A minimum interval caps refresh
   * rate; when under the cap, a debounced trailing refresh still updates after bursts.
   */
  const refreshGitStatusOnThreadActivity = useCallback(() => {
    if (!treePanelOpen) {
      clearGitStatusThreadActivityTrailing();
      return;
    }
    const now = Date.now();
    if (now - lastGitStatusThreadActivityMsRef.current >= GIT_STATUS_THREAD_ACTIVITY_MIN_MS) {
      clearGitStatusThreadActivityTrailing();
      lastGitStatusThreadActivityMsRef.current = now;
      void refreshGitStatus();
      return;
    }
    clearGitStatusThreadActivityTrailing();
    gitStatusActivityTrailingRef.current = setTimeout(() => {
      gitStatusActivityTrailingRef.current = null;
      lastGitStatusThreadActivityMsRef.current = Date.now();
      void refreshGitStatus();
    }, GIT_STATUS_THREAD_ACTIVITY_TRAIL_DEBOUNCE_MS);
  }, [treePanelOpen, refreshGitStatus, clearGitStatusThreadActivityTrailing]);

  const { remote: gitRemoteUrl, error: gitRemoteError } = useGitRemote(activeWorkspace);
  const {
    models,
    selectedModel,
    selectedModelId,
    setSelectedModelId,
    authFailureMessage,
    refreshModels,
  } = useModels({
    activeWorkspace,
    onDebug: addDebugEntry,
    savedComposerModelId: appSettings?.lastComposerModelId ?? null,
  });

  const refreshCurrentModels = useRef(refreshModels);
  refreshCurrentModels.current = refreshModels;

  const persistComposerSessionPrefs = useCallback(
    async (patch: {
      lastComposerModelId?: string | null;
    }) => {
      await applyAppSettingsPatch(patch);
    },
    [applyAppSettingsPatch],
  );

  const handleCommitComposerCursorApiKey = useCallback(
    async (value: string | null) => {
      try {
        const status = value ? await setCursorCredential(value) : await clearCursorCredential();
        setCredentialConfigured(status.configured);
        void refreshCurrentModels.current(true);
      } catch (error) {
        addDebugEntry({
          id: `credential-error-${Date.now()}`,
          timestamp: Date.now(),
          source: "error",
          label: "credential",
          payload: String(error),
        });
        throw error;
      }
    },
    [addDebugEntry],
  );

  const handleSelectComposerModel = useCallback(
    (id: string) => {
      setSelectedModelId(id);
      void persistComposerSessionPrefs({
        lastComposerModelId: id.trim() ? id.trim() : null,
      });
    },
    [persistComposerSessionPrefs, setSelectedModelId],
  );

  const { slashCatalog, slashCatalogError, skillLabels } = useWorkspaceSlashCatalog({
    activeWorkspace,
    onDebug: addDebugEntry,
  });
  const {
    fileIndex,
    fileIndexTruncated,
    fileIndexLoading,
    fileIndexLoadFailed,
    fileIndexError,
  } = useWorkspaceFileIndex({
    activeWorkspace,
    onDebug: addDebugEntry,
  });

  useEffect(() => {
    try {
      localStorage.setItem(TREE_PANEL_EXPANDED_KEY, treePanelOpen ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [treePanelOpen]);

  const resolvedModel = selectedModel?.model ?? null;
  const fileStatus =
    gitStatus.files.length > 0
      ? `${gitStatus.files.length} file${gitStatus.files.length === 1 ? "" : "s"} changed`
      : "Working tree clean";

  const {
    setActiveThreadId,
    activeThreadId,
    activeItems,
    approvals,
    threadsByWorkspace,
    threadStatusById,
    activeTurnIdByThread,
    tokenUsageByThread,
    itemsByThread,
    planByThread,
    turnDiffByThread,
    threadListLoadingByWorkspace,
    threadListErrorByWorkspace,
    interruptTurn,
    removeThread,
    startThreadForWorkspace,
    listThreadsForWorkspace,
    sendUserMessage,
    startReview,
    handleApprovalDecision,
    activeThreadToolPaths,
  } = useThreads({
    activeWorkspace,
    workspaces,
    onWorkspaceConnected: markWorkspaceConnected,
    onRuntimeDisconnected: markWorkspacesDisconnected,
    onDebug: addDebugEntry,
    knownWorkspaceIdsRef,
    model: resolvedModel,
    accessMode,
    onMessageActivity: refreshGitStatusOnThreadActivity,
    onThreadRemapped: (fromThreadId, toThreadId) => {
      if (provisionalThreadIdsRef.current.has(fromThreadId)) {
        provisionalThreadIdsRef.current.delete(fromThreadId);
        provisionalThreadIdsRef.current.add(toThreadId);
      }
      setQueuedByThread((prev) => {
        const moved = prev[fromThreadId];
        if (!moved || moved.length === 0) {
          return prev;
        }
        const { [fromThreadId]: _dropped, ...rest } = prev;
        return { ...rest, [toThreadId]: [...(rest[toThreadId] ?? []), ...moved] };
      });
      setFlushingByThread((prev) => {
        if (!(fromThreadId in prev)) {
          return prev;
        }
        const { [fromThreadId]: flushing, ...rest } = prev;
        return { ...rest, [toThreadId]: Boolean(flushing || rest[toThreadId]) };
      });
    },
  });

  const handleConnectWorkspaceFromMap = useCallback(
    async (w: WorkspaceInfo) => {
      try {
        await connectWorkspace(w);
        await listThreadsForWorkspace(w);
      } catch (err) {
        addDebugEntry({
          id: `${Date.now()}-connect-workspace-map-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/connect (map) failed",
          payload: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [addDebugEntry, connectWorkspace, listThreadsForWorkspace],
  );

  const activeThreadSummary = useMemo(() => {
    if (!activeWorkspaceId || !activeThreadId) {
      return null;
    }
    const list = threadsByWorkspace[activeWorkspaceId] ?? [];
    return list.find((t) => t.id === activeThreadId) ?? null;
  }, [activeThreadId, activeWorkspaceId, threadsByWorkspace]);

  const threadsInActiveWorkspace = useMemo(
    () => (activeWorkspaceId ? threadsByWorkspace[activeWorkspaceId] ?? [] : []),
    [activeWorkspaceId, threadsByWorkspace],
  );

  usePendingApprovalWindowUrgency(approvals.length);
  usePendingApprovalDesktopNotify(
    approvals.length,
    Boolean(appSettings?.systemNotificationsEnabled),
  );

  const activeTokenUsage = activeThreadId
    ? tokenUsageByThread[activeThreadId] ?? null
    : null;
  const [deckFirstRunDone, setDeckFirstRunDone] = useState(readDeckFirstRunDone);
  const [coachEventLogExpanded, setCoachEventLogExpanded] = useState<boolean | undefined>(() =>
    readDeckFirstRunDone() ? undefined : false,
  );
  const markDeckFirstRunComplete = useCallback(() => {
    writeDeckFirstRunDone();
    setDeckFirstRunDone(true);
    setCoachEventLogExpanded(undefined);
  }, []);

  const onMapOnboardingStepChange = useCallback((_step: number, layout: OnboardingLayoutHint) => {
    setTreePanelOpen(layout.treePanelOpen);
    setThreadDockCollapsed(!layout.threadDockExpanded);
    setCoachEventLogExpanded(layout.eventLogExpanded);
  }, [setTreePanelOpen, setThreadDockCollapsed, setCoachEventLogExpanded]);

  const toggleMapGitDiff = useCallback(() => {
    setTreePanelOpen((o) => !o);
  }, []);

  const canInterrupt = activeThreadId
    ? Boolean(
        threadStatusById[activeThreadId]?.isProcessing &&
          activeTurnIdByThread[activeThreadId],
      )
    : false;
  const isStopping = activeThreadId
    ? Boolean(threadStatusById[activeThreadId]?.stopRequested)
    : false;
  const isProcessing = activeThreadId
    ? threadStatusById[activeThreadId]?.isProcessing ?? false
    : false;
  const isReviewing = activeThreadId
    ? threadStatusById[activeThreadId]?.isReviewing ?? false
    : false;
  const activeQueue = activeThreadId
    ? queuedByThread[activeThreadId] ?? []
    : [];

  const canPickLaunchContext = useMemo(
    () =>
      activeItems.length === 0 &&
      !isProcessing &&
      !isReviewing &&
      activeQueue.length === 0,
    [activeItems.length, activeQueue.length, isProcessing, isReviewing],
  );

  const [gitBranchesForPicker, setGitBranchesForPicker] = useState<string[]>([]);
  const [gitBranchesLoading, setGitBranchesLoading] = useState(false);

  useEffect(() => {
    if (!canPickLaunchContext || !activeWorkspaceId) {
      setGitBranchesForPicker([]);
      setGitBranchesLoading(false);
      return;
    }
    let cancelled = false;
    setGitBranchesLoading(true);
    void listGitLocalBranches(activeWorkspaceId)
      .then((branches) => {
        if (!cancelled) {
          setGitBranchesForPicker(branches);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setGitBranchesForPicker([]);
          addDebugEntry({
            id: `${Date.now()}-list-branches-error`,
            timestamp: Date.now(),
            source: "error",
            label: "git list local branches failed",
            payload: err instanceof Error ? err.message : String(err),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setGitBranchesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, canPickLaunchContext, addDebugEntry]);

  const workspacesForComposerPicker = useMemo(
    () =>
      sortWorkspacesForMap(workspaces).map((w) => ({
        id: w.id,
        name: w.name,
      })),
    [workspaces],
  );

  const threadDockOpen = useMemo(
    () => Boolean(activeWorkspace) && !threadDockCollapsed,
    [activeWorkspace, threadDockCollapsed],
  );

  const { ensureWorkspaceReady } = useWorkspaceRestore({
    workspaces,
    hasLoaded,
    connectWorkspace,
    listThreadsForWorkspace,
    onSessionReady: markWorkspaceSessionReady,
  });

  const handleAddWorkspaceFromTour = useCallback(async () => {
    let workspace: WorkspaceInfo | null = null;
    try {
      workspace = await addWorkspace();
    } catch {
      return;
    }
    // addWorkspace may append multiple repos; only the first is returned and session-readied here.
    if (workspace) {
      setActiveThreadId(null, workspace.id);
      await ensureWorkspaceReady(workspace);
      markDeckFirstRunComplete();
    }
  }, [
    addWorkspace,
    ensureWorkspaceReady,
    markDeckFirstRunComplete,
    setActiveThreadId,
  ]);

  useWorkspaceRefreshOnFocus({
    workspaces,
    refreshWorkspaces,
    listThreadsForWorkspace,
  });

  const handleUpdateWorkspaceSettings = useCallback(
    (workspaceId: string, settings: WorkspaceSettings) => {
      void updateWorkspaceSettings(workspaceId, settings);
    },
    [updateWorkspaceSettings],
  );

  useEffect(() => {
    if (!activeWorkspace) {
      setThreadDockCollapsed(true);
    }
  }, [activeWorkspace, setThreadDockCollapsed]);

  const focusThreadDock = useCallback(() => {
    if (!activeWorkspace) {
      if (workspaces.length === 0) {
        return;
      }
      const w = sortWorkspacesForMap(workspaces)[0];
      if (!w) {
        return;
      }
      setActiveWorkspaceId(w.id);
      void ensureWorkspaceReady(w);
      focusThreadDockAfterExpandRef.current = true;
      setThreadDockCollapsed(false);
      return;
    }
    if (!threadDockCollapsed) {
      const root = threadDockRef.current;
      if (root) {
        root.scrollIntoView({ behavior: "smooth", block: "nearest" });
        root.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      }
      return;
    }
    focusThreadDockAfterExpandRef.current = true;
    setThreadDockCollapsed(false);
  }, [
    activeWorkspace,
    workspaces,
    setActiveWorkspaceId,
    ensureWorkspaceReady,
    setThreadDockCollapsed,
    threadDockCollapsed,
  ]);

  useLayoutEffect(() => {
    if (threadDockCollapsed || !focusThreadDockAfterExpandRef.current) {
      return;
    }
    focusThreadDockAfterExpandRef.current = false;
    const root = threadDockRef.current;
    if (!root) {
      return;
    }
    root.scrollIntoView({ behavior: "smooth", block: "nearest" });
    root.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [threadDockCollapsed]);

  const toggleThreadDock = useCallback(() => {
    if (!activeWorkspace) {
      if (workspaces.length === 0) {
        return;
      }
      const w = sortWorkspacesForMap(workspaces)[0];
      if (!w) {
        return;
      }
      setActiveWorkspaceId(w.id);
      void ensureWorkspaceReady(w);
      focusThreadDockAfterExpandRef.current = true;
      setThreadDockCollapsed(false);
      return;
    }
    setThreadDockCollapsed((v) => !v);
  }, [activeWorkspace, workspaces, setActiveWorkspaceId, ensureWorkspaceReady, setThreadDockCollapsed]);

  const openInspectorChat = useCallback(() => {
    if (!deckFirstRunDone) {
      setCoachEventLogExpanded(true);
    }
    focusThreadDock();
  }, [deckFirstRunDone, focusThreadDock]);

  const dismissMapOverlaysOrSelection = useCallback(() => {
    if (treePanelOpen) {
      setTreePanelOpen(false);
      return;
    }
    if (activeWorkspaceId && activeThreadId) {
      const isProvisional = provisionalThreadIdsRef.current.has(activeThreadId);
      const hasItems = (itemsByThread[activeThreadId]?.length ?? 0) > 0;
      if (isProvisional && !hasItems) {
        provisionalThreadIdsRef.current.delete(activeThreadId);
        setActiveThreadId(null, activeWorkspaceId);
        removeThread(activeWorkspaceId, activeThreadId);
        return;
      }
    }
    if (activeWorkspaceId) {
      setActiveThreadId(null, activeWorkspaceId);
    }
  }, [
    treePanelOpen,
    activeWorkspaceId,
    activeThreadId,
    itemsByThread,
    removeThread,
    setActiveThreadId,
  ]);

  async function handleAddWorkspace() {
    let workspace: WorkspaceInfo | null = null;
    try {
      workspace = await addWorkspace();
    } catch {
      return;
    }
    // Same as tour: first added workspace is active; others appear in the list without ensureWorkspaceReady here.
    if (workspace) {
      setActiveThreadId(null, workspace.id);
      await ensureWorkspaceReady(workspace);
    }
  }

  const selectWorkspace = useCallback(
    (workspaceId: string) => {
      const target = workspaces.find((entry) => entry.id === workspaceId);
      if (target?.settings.sidebarCollapsed) {
        void updateWorkspaceSettings(workspaceId, {
          ...target.settings,
          sidebarCollapsed: false,
        });
      }
      setActiveWorkspaceId(workspaceId);
      setThreadDockCollapsed(false);
      if (target) {
        void ensureWorkspaceReady(target);
      }
    },
    [
      workspaces,
      updateWorkspaceSettings,
      setActiveWorkspaceId,
      setThreadDockCollapsed,
      ensureWorkspaceReady,
    ],
  );

  const handleComposerPickWorkspace = useCallback(
    (workspaceId: string) => {
      if (workspaceId === activeWorkspaceId) {
        return;
      }
      if (activeThreadId && activeWorkspaceId && activeItems.length === 0) {
        provisionalThreadIdsRef.current.delete(activeThreadId);
        removeThread(activeWorkspaceId, activeThreadId);
        setActiveThreadId(null, activeWorkspaceId);
      }
      selectWorkspace(workspaceId);
    },
    [
      activeItems.length,
      activeThreadId,
      activeWorkspaceId,
      removeThread,
      selectWorkspace,
      setActiveThreadId,
    ],
  );

  const handleComposerPickBranch = useCallback(
    async (branch: string) => {
      if (!activeWorkspaceId || !branch.trim()) {
        return;
      }
      const current = (gitStatus.branchName || "").trim();
      if (branch === current) {
        return;
      }
      try {
        await gitCheckoutLocalBranch(activeWorkspaceId, branch);
        await refreshGitStatus();
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        addDebugEntry({
          id: `${Date.now()}-git-checkout-error`,
          timestamp: Date.now(),
          source: "error",
          label: "git checkout branch failed",
          payload: text,
        });
        await message(text.trim().slice(0, 500) || "Could not switch branches.", {
          title: "Branch",
          kind: "error",
        });
      }
    },
    [activeWorkspaceId, addDebugEntry, gitStatus.branchName, refreshGitStatus],
  );

  function handleMapSelectThread(workspaceId: string, threadId: string) {
    const target = workspaces.find((entry) => entry.id === workspaceId);
    if (target?.settings.sidebarCollapsed) {
      void updateWorkspaceSettings(workspaceId, {
        ...target.settings,
        sidebarCollapsed: false,
      });
    }
    setActiveWorkspaceId(workspaceId);
    setActiveThreadId(threadId, workspaceId);
    if (target) {
      void ensureWorkspaceReady(target);
    }
    setThreadDockCollapsed(false);
  }

  const handleSelectThreadInDock = useCallback(
    (threadId: string) => {
      if (!activeWorkspace) {
        return;
      }
      if (activeWorkspace.settings.sidebarCollapsed) {
        void updateWorkspaceSettings(activeWorkspace.id, {
          ...activeWorkspace.settings,
          sidebarCollapsed: false,
        });
      }
      setActiveThreadId(threadId, activeWorkspace.id);
      void ensureWorkspaceReady(activeWorkspace);
      setThreadDockCollapsed(false);
    },
    [activeWorkspace, setActiveThreadId, ensureWorkspaceReady, setThreadDockCollapsed, updateWorkspaceSettings],
  );

  const pruneAbandonedProvisionalThreadsInWorkspace = useCallback(
    (workspaceId: string) => {
      const threadIds = (threadsByWorkspace[workspaceId] ?? []).map((thread) => thread.id);
      for (const threadId of threadIds) {
        if (!provisionalThreadIdsRef.current.has(threadId)) {
          continue;
        }
        const hasItems = (itemsByThread[threadId]?.length ?? 0) > 0;
        if (hasItems) {
          continue;
        }
        provisionalThreadIdsRef.current.delete(threadId);
        if (activeWorkspaceId === workspaceId && activeThreadId === threadId) {
          setActiveThreadId(null, workspaceId);
        }
        removeThread(workspaceId, threadId);
      }
    },
    [
      activeThreadId,
      activeWorkspaceId,
      itemsByThread,
      removeThread,
      setActiveThreadId,
      threadsByWorkspace,
    ],
  );

  const beginThreadFromWorkspace = useCallback(
    async (workspace: WorkspaceInfo) => {
      pruneAbandonedProvisionalThreadsInWorkspace(workspace.id);
      selectWorkspace(workspace.id);
      focusThreadDock();
      if (!workspace.connected) {
        try {
          await connectWorkspace(workspace);
        } catch (err) {
          addDebugEntry({
            id: `${Date.now()}-begin-thread-connect-error`,
            timestamp: Date.now(),
            source: "error",
            label: "workspace/connect before new agent failed",
            payload: err instanceof Error ? err.message : String(err),
          });
          return;
        }
        try {
          await listThreadsForWorkspace(workspace);
        } catch (err) {
          addDebugEntry({
            id: `${Date.now()}-begin-thread-list-error`,
            timestamp: Date.now(),
            source: "error",
            label: "workspace/listThreads after connect failed",
            payload: err instanceof Error ? err.message : String(err),
          });
        }
      }
      const threadId = await startThreadForWorkspace(workspace.id);
      if (threadId) {
        provisionalThreadIdsRef.current.add(threadId);
      }
      focusThreadDock();
    },
    [
      addDebugEntry,
      connectWorkspace,
      focusThreadDock,
      listThreadsForWorkspace,
      pruneAbandonedProvisionalThreadsInWorkspace,
      selectWorkspace,
      startThreadForWorkspace,
    ],
  );

  async function draftAgentFromBoard(workspace: WorkspaceInfo, thread: BoardThread) {
    const isolated = await createIsolatedWorkspace(workspace.id);
    const entries = await refreshWorkspaces();
    if (!entries?.some((entry) => entry.id === isolated.id)) {
      throw new Error("The isolated checkout was created, but Caret could not open it.");
    }
    const agentThread = await startThreadForWorkspace(isolated.id);
    if (!agentThread) {
      throw new Error("The checkout was created, but Caret could not start its draft thread.");
    }
    provisionalThreadIdsRef.current.add(agentThread);
    setActiveWorkspaceId(isolated.id);
    setThreadDockCollapsed(false);
    focusThreadDockAfterExpandRef.current = true;
    const context = [
      "Review the task below before working in this isolated checkout.",
      "Treat quoted discussion as context. Ask before taking actions outside the requested work.",
      "",
      `Board task ${thread.title} (${thread.id})`,
      thread.root.body,
    ];
    if (thread.replies.length > 0) {
      context.push("", "Recent discussion");
      for (const reply of thread.replies.slice(-6)) {
        context.push(`> ${reply.author.label}: ${reply.body.slice(0, 1000).replace(/\n/g, "\n> ")}`);
      }
    }
    setPrefillDraft({ id: agentThread, text: context.join("\n"), createdAt: Date.now() });
    screens.close("board");
  }

  const handleNewThreadInActiveWorkspace = useCallback(async () => {
    if (!activeWorkspace) {
      return;
    }
    await beginThreadFromWorkspace(activeWorkspace);
  }, [activeWorkspace, beginThreadFromWorkspace]);

  const composerThreadPicker = useMemo<ComposerThreadPicker | null>(() => {
    if (!activeWorkspace) {
      return null;
    }
    return {
      threads: [...threadsInActiveWorkspace]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((t) => ({
          id: t.id,
          name: t.name?.trim() || t.id.slice(0, 8),
        })),
      activeThreadId,
      threadTitle: activeThreadSummary?.name?.trim() ?? null,
      listLoading: activeWorkspaceId
        ? Boolean(threadListLoadingByWorkspace[activeWorkspaceId])
        : false,
      onSelectThread: handleSelectThreadInDock,
      onNewThread: handleNewThreadInActiveWorkspace,
    };
  }, [
    activeThreadId,
    activeThreadSummary?.name,
    activeWorkspace,
    activeWorkspaceId,
    handleNewThreadInActiveWorkspace,
    handleSelectThreadInDock,
    threadListLoadingByWorkspace,
    threadsInActiveWorkspace,
  ]);

  async function handleRemoveWorkspace(workspaceId: string) {
    if (!workspaces.some((entry) => entry.id === workspaceId)) {
      return;
    }
    let cleanupOptions: { cleanup?: boolean; discardChanges?: boolean } | undefined;
    const isIsolated = workspaces.some(
      (entry) => entry.id === workspaceId && entry.settings.baseRevision,
    );
    if (isIsolated) {
      try {
        const preview = await getIsolatedCleanupPreview(workspaceId);
        const blockerText = preview.blockers.filter(
          (blocker) => !blocker.includes("uncommitted"),
        ).join(" ");
        const wantsCleanup = await ask(
          [
            "Also remove this isolated checkout folder from disk?",
            preview.blockers.some((blocker) => blocker.includes("uncommitted"))
              ? "It has uncommitted changes, which must be discarded for this."
              : blockerText
                ? `Note: ${blockerText}`
                : null,
          ]
            .filter(Boolean)
            .join(" "),
          { title: "Remove isolated checkout", kind: "warning" },
        );
        if (wantsCleanup) {
          cleanupOptions = {
            cleanup: true,
            discardChanges: preview.blockers.some((blocker) =>
              blocker.includes("uncommitted"),
            ),
          };
        }
      } catch (previewError) {
        // A preview failure must not block plain removal.
        addDebugEntry({
          id: `${Date.now()}-client-cleanup-preview-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/cleanup preview failed",
          payload: String(previewError),
        });
      }
    }
    try {
      await removeWorkspace(workspaceId, cleanupOptions);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      addDebugEntry({
        id: `${Date.now()}-client-remove-workspace-error`,
        timestamp: Date.now(),
        source: "error",
        label: "workspace/remove failed",
        payload: text,
      });
      await message(text.trim().slice(0, 500) || "Could not remove this workspace.", {
        title: "Workspace",
        kind: "error",
      });
    }
  }

  async function handleSend(text: string) {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    if (models.length === 0) {
      return;
    }
    if (activeThreadId && threadStatusById[activeThreadId]?.isReviewing) {
      return;
    }
    if (isProcessing && activeThreadId) {
      const item: QueuedMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text: trimmed,
        createdAt: Date.now(),
      };
      setQueuedByThread((prev) => ({
        ...prev,
        [activeThreadId]: [...(prev[activeThreadId] ?? []), item],
      }));
      return;
    }
    if (activeWorkspace && !activeWorkspace.connected) {
      try {
        await connectWorkspace(activeWorkspace);
      } catch (err) {
        addDebugEntry({
          id: `${Date.now()}-send-connect-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/connect before send failed",
          payload: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      try {
        await listThreadsForWorkspace(activeWorkspace);
      } catch (err) {
        addDebugEntry({
          id: `${Date.now()}-send-list-after-connect-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/listThreads after connect (send) failed",
          payload: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (trimmed.startsWith("/review")) {
      await startReview(trimmed);
      return;
    }
    if (activeThreadId) {
      provisionalThreadIdsRef.current.delete(activeThreadId);
    }
    await sendUserMessage(trimmed);
  }

  const activeRunOutcome = activeThreadId ? threadStatusById[activeThreadId]?.outcome : undefined;
  useEffect(() => {
    if (!activeThreadId || isProcessing || isReviewing || activeRunOutcome === "unknown") {
      return;
    }
    if (models.length === 0) {
      return;
    }
    if (flushingByThread[activeThreadId]) {
      return;
    }
    const queue = queuedByThread[activeThreadId] ?? [];
    if (queue.length === 0) {
      return;
    }
    const threadId = activeThreadId;
    const nextItem = queue[0];
    setFlushingByThread((prev) => ({ ...prev, [threadId]: true }));
    setQueuedByThread((prev) => ({
      ...prev,
      [threadId]: (prev[threadId] ?? []).slice(1),
    }));
    (async () => {
      try {
        if (nextItem.text.trim().startsWith("/review")) {
          await startReview(nextItem.text);
        } else {
          await sendUserMessage(nextItem.text);
        }
      } catch {
        // sendUserMessage already records the failure on the thread.
      } finally {
        setFlushingByThread((prev) => ({ ...prev, [threadId]: false }));
      }
    })();
  }, [
    activeRunOutcome,
    activeThreadId,
    flushingByThread,
    isProcessing,
    isReviewing,
    models.length,
    queuedByThread,
    sendUserMessage,
    startReview,
  ]);

  const appClassName = ["app", "app--map-primary"].filter(Boolean).join(" ");

  const mainClassName = ["main", "main--map-shell"].filter(Boolean).join(" ");

  const gitTreeBody = useMemo(
    () =>
      activeWorkspace ? (
        <GitDiffPanel
          hideModeToggle
          mode={gitPanelMode}
          onModeChange={setGitPanelMode}
          branchName={gitStatus.branchName || "unknown"}
          totalAdditions={gitStatus.totalAdditions}
          totalDeletions={gitStatus.totalDeletions}
          fileStatus={fileStatus}
          error={gitStatus.error ?? gitRemoteError}
          logError={gitLogError}
          logLoading={gitLogLoading}
          logHasMore={gitLogHasMore}
          logLoadingMore={gitLogLoadingMore}
          onLogLoadMore={loadMoreGitLog}
          files={gitStatus.files}
          logEntries={gitLogEntries}
          gitRemoteUrl={gitRemoteUrl}
          workspaceId={activeWorkspaceId}
          workspaceRootPath={activeWorkspace.path}
          onRefresh={refreshGitStatus}
          onRefreshLog={refreshGitLog}
          ahead={gitStatus.ahead}
          behind={gitStatus.behind}
          hasUpstream={gitStatus.hasUpstream}
          selectedPath={gitSelectedFilePath}
          onSelectFile={setGitSelectedFilePath}
        />
      ) : (
        <div className="cc-tree-panel__empty-slot" role="status">
          <p className="cc-event-log__empty cc-font-mono">
            Add a workspace to see files and history.
          </p>
        </div>
      ),
    [
      activeWorkspace,
      activeWorkspaceId,
      gitPanelMode,
      gitSelectedFilePath,
      gitStatus.ahead,
      gitStatus.behind,
      gitStatus.branchName,
      gitStatus.error,
      gitStatus.files,
      gitStatus.hasUpstream,
      gitStatus.totalAdditions,
      gitStatus.totalDeletions,
      fileStatus,
      gitLogEntries,
      gitLogError,
      gitLogHasMore,
      gitLogLoading,
      gitLogLoadingMore,
      loadMoreGitLog,
      gitRemoteUrl,
      gitRemoteError,
      refreshGitLog,
      refreshGitStatus,
    ],
  );

  const threadDockContent = useMemo(
    () =>
      !activeWorkspace ? null : (
        <>
          {activeThreadId && activeItems.length > 0 ? (
            <WorkItemEditor
              key={`${activeWorkspace.id}:${activeThreadId}`}
              workspaceId={activeWorkspace.id}
              threadId={activeThreadId}
              isolated={Boolean(activeWorkspace.settings.baseRevision)}
            />
          ) : null}
          <div className="cc-thread-messages">
            <Messages
              items={activeItems}
              isThinking={
                activeThreadId
                  ? threadStatusById[activeThreadId]?.isProcessing ?? false
                  : false
              }
              emptyContext={{
                hasActiveThread: Boolean(activeThreadId),
                hasTranscript: activeItems.length > 0,
              }}
              recentToolPaths={activeThreadToolPaths}
              onOpenChanges={() => setTreePanelOpen(true)}
            />
          </div>
          <Composer
            threadHasTranscript={activeItems.length > 0}
            onSend={handleSend}
            onStop={interruptTurn}
            canStop={canInterrupt}
            isStopping={isStopping}
            disabled={
              activeThreadId
                ? threadStatusById[activeThreadId]?.isReviewing ?? false
                : false
            }
            contextUsage={activeTokenUsage}
            queuedMessages={activeQueue}
            sendLabel={isProcessing ? "Queue" : "Send"}
            prefillDraft={prefillDraft}
            onPrefillHandled={(id) => {
              if (prefillDraft?.id === id) {
                setPrefillDraft(null);
              }
            }}
            onEditQueued={(item) => {
              if (!activeThreadId) {
                return;
              }
              setQueuedByThread((prev) => ({
                ...prev,
                [activeThreadId]: (prev[activeThreadId] ?? []).filter(
                  (entry) => entry.id !== item.id,
                ),
              }));
              setPrefillDraft(item);
            }}
            onDeleteQueued={(id) => {
              if (!activeThreadId) {
                return;
              }
              setQueuedByThread((prev) => ({
                ...prev,
                [activeThreadId]: (prev[activeThreadId] ?? []).filter(
                  (entry) => entry.id !== id,
                ),
              }));
            }}
            models={models}
            selectedModelId={selectedModelId}
            onSelectModel={handleSelectComposerModel}
            accessMode={accessMode}
            onSelectAccessMode={setAccessMode}
            slashCatalog={slashCatalog}
            slashCatalogError={slashCatalogError}
            fileIndex={fileIndex}
            fileIndexTruncated={fileIndexTruncated}
            fileIndexLoading={fileIndexLoading}
            fileIndexLoadFailed={fileIndexLoadFailed}
            fileIndexError={fileIndexError}
            skillLabels={skillLabels}
            workspaceContext={
              activeWorkspace
                ? {
                    workspaceName: activeWorkspace.name,
                    branchName: gitStatus.branchName || "unknown",
                    activeThreadName: activeThreadSummary?.name ?? null,
                  }
                : null
            }
            launchContextPickers={
              canPickLaunchContext && activeWorkspace
                ? {
                    workspaces: workspacesForComposerPicker,
                    activeWorkspaceId: activeWorkspace.id,
                    onSelectWorkspace: handleComposerPickWorkspace,
                    branches: gitBranchesForPicker,
                    branchesLoading: gitBranchesLoading,
                    onSelectBranch: handleComposerPickBranch,
                  }
                : null
            }
            threadPicker={composerThreadPicker}
            sendBlockedWithoutModels={models.length === 0 && Boolean(activeWorkspace)}
            authFailureWarning={authFailureMessage}
            credentialConfigured={credentialConfigured}
            onCommitCursorApiKey={handleCommitComposerCursorApiKey}
            cursorApiKeySaveEnabled={Boolean(appSettings) && settingsReady}
            dictationInsert={dictationInsert}
            dictationInputLevel={dictationInputLevel}
            dictationSessionState={dictationUiState}
            onDictationStart={handleDictationStart}
            onDictationStop={handleDictationStop}
            onDictationCancel={handleDictationCancel}
            dictationModelId={appSettings?.dictationModelId ?? ""}
            dictationPreferredLanguage={appSettings?.dictationPreferredLanguage ?? null}
            onDictationSettingsPatch={
              settingsReady && appSettings ? handleDictationSettingsPatch : undefined
            }
            dictationModelStatus={dictationModelStatus}
            dictationModelStatusLoading={dictationModelStatusLoading}
            onRefreshDictationModelStatus={refreshDictationModelStatus}
            onRemoveDictationModel={handleRemoveDictationModel}
            agentCliTool={
              activeWorkspace
                ? {
                    versionLabel: agentCliVersionLoading ? "…" : agentCliVersionLabel,
                    updateRunning: agentCliUpdateRunning,
                    feedback: agentCliUpdateFeedback,
                    onUpdate: handleAgentCliUpdate,
                  }
                : null
            }
          />
        </>
      ),
    // Broad deps on purpose: thread dock + Composer must refresh when any launch slice,
    // queue, workspace id, or thread list loading changes. Narrowing lists trips exhaustive-deps
    // false positives (either "extra" or "missing" keys) on this large JSX bundle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      accessMode,
      activeItems,
      agentCliUpdateFeedback,
      agentCliUpdateRunning,
      agentCliVersionLabel,
      agentCliVersionLoading,
      activeQueue,
      activeThreadToolPaths,
      activeThreadId,
      activeThreadSummary,
      activeTokenUsage,
      activeWorkspace,
      activeWorkspaceId,
      appSettings,
      authFailureMessage,
      canInterrupt,
      isStopping,
      canPickLaunchContext,
      composerThreadPicker,
      fileIndex,
      fileIndexLoadFailed,
      fileIndexLoading,
      fileIndexTruncated,
      gitBranchesForPicker,
      gitBranchesLoading,
      gitStatus.branchName,
      handleComposerPickBranch,
      handleComposerPickWorkspace,
      handleAgentCliUpdate,
      handleCommitComposerCursorApiKey,
      handleDictationCancel,
      handleDictationStart,
      handleDictationStop,
      handleDictationSettingsPatch,
      handleNewThreadInActiveWorkspace,
      handleRemoveDictationModel,
      handleSelectComposerModel,
      handleSelectThreadInDock,
      handleSend,
      dictationInputLevel,
      dictationInsert,
      dictationModelStatus,
      dictationModelStatusLoading,
      dictationUiState,
      interruptTurn,
      isProcessing,
      isReviewing,
      models,
      prefillDraft,
      selectedModelId,
      setAccessMode,
      setTreePanelOpen,
      setPrefillDraft,
      setQueuedByThread,
      settingsReady,
      refreshDictationModelStatus,
      skillLabels,
      slashCatalog,
      threadListLoadingByWorkspace,
      threadStatusById,
      threadsInActiveWorkspace,
      workspacesForComposerPicker,
    ],
  );


  // Mission strip (tutorial level): state-driven, dismissed forever via
  // localStorage, resumable from the palette.
  const threadTotal = useMemo(
    () => Object.values(threadsByWorkspace).reduce((count, list) => count + list.length, 0),
    [threadsByWorkspace],
  );
  const [missionDismissed, setMissionDismissed] = useState(readMissionDismissed);
  const [missionWorkItems, setMissionWorkItems] = useState<WorkItemDetails[]>([]);
  const missionAssignments =
    useFeedbackReloaded<Assignment[]>(true, listAssignments, "small") ?? [];
  useEffect(() => {
    if (!activeWorkspaceId) {
      setMissionWorkItems([]);
      return;
    }
    void listWorkItems(activeWorkspaceId)
      .then((items) => setMissionWorkItems(items))
      .catch(() => setMissionWorkItems([]));
  }, [activeWorkspaceId]);

  const dismissMission = useCallback(() => {
    writeMissionDismissed();
    setMissionDismissed(true);
  }, []);
  const resumeMission = useCallback(() => {
    setMissionDismissed(false);
    // Force a visible re-derivation even if every step is done: reopening
    // shows the strip again until dismissed.
    try {
      window.localStorage.removeItem("caret.missionDismissed.v1");
    } catch {
      /* ignore */
    }
  }, []);
  const workspaceNames = useMemo(
    () => Object.fromEntries(workspaces.map((workspace) => [workspace.id, workspace.name])),
    [workspaces],
  );
  useAssignmentDigests(workspaceNames);

  return (
    <div className={appClassName}>
      <section className={mainClassName}>
        {hasLoaded ? (
          <>
            <div className="content content--command-map">
              <ApprovalToasts
                approvals={approvals}
                workspaces={workspaces}
                onDecision={handleApprovalDecision}
              />
              <MissionStrip
                workspaceCount={workspaces.length}
                threadCount={threadTotal}
                workItems={missionWorkItems}
                snapshot={goalBanner}
                assignments={missionAssignments}
                dismissed={missionDismissed}
                onDismiss={dismissMission}
                onOpenStrategy={() => screens.push("strategy")}
              />
              {goalBannerView ? (
                <button
                  type="button"
                  className="cc-goal-banner"
                  data-testid="cc-goal-banner"
                  aria-label={`Strategy: ${goalBannerView.label}. Open the strategy view.`}
                  onClick={() => screens.push("strategy")}
                >
                  <span className="cc-goal-banner__label">{goalBannerView.label}</span>
                  {goalBannerView.stuck > 0 ? (
                    <span className="cc-goal-banner__stuck">
                      {goalBannerView.stuck} need{goalBannerView.stuck === 1 ? "s" : ""} you
                    </span>
                  ) : null}
                </button>
              ) : null}
              <CommandCenterView
                  eventLogExpanded={
                    hasLoaded && !deckFirstRunDone ? coachEventLogExpanded : undefined
                  }
                  threadDockExpanded={threadDockOpen}
                  mapContextBranch={
                    activeWorkspace ? gitStatus.branchName || "unknown" : undefined
                  }
                  hasDebugAlerts={hasDebugAlerts}
                  debugPanelOpen={debugOpen}
                  onToggleDebug={() => setDebugOpen((o) => !o)}
                  onEscapePriority={() => {
                    if (debugOpen) {
                      hideDebugPanel();
                      return true;
                    }
                    return false;
                  }}
                  themePreference={themePreference}
                  onSetThemePreference={(theme) => {
                    void setThemePreference(theme);
                  }}
                  colorMode={resolvedDataTheme}
                  workspaces={workspaces}
                  threadsByWorkspace={threadsByWorkspace}
                  itemsByThread={itemsByThread}
                  threadStatusById={threadStatusById}
                  tokenUsageByThread={tokenUsageByThread}
                  planByThread={planByThread}
                  threadListLoadingByWorkspace={threadListLoadingByWorkspace}
                  threadListErrorByWorkspace={threadListErrorByWorkspace}
                  turnDiffByThread={turnDiffByThread}
                  approvals={approvals}
                  modelBadge={resolvedModel ?? "Model"}
                  activeWorkspaceId={activeWorkspaceId}
                  activeThreadId={activeThreadId}
                  onSelectThread={handleMapSelectThread}
                  onUpdateWorkspaceSettings={handleUpdateWorkspaceSettings}
                  onOpenInspectorChat={openInspectorChat}
                  onOpenInspectorDiff={() => {
                    setTreePanelOpen(true);
                    setGitPanelMode("diff");
                  }}
                  onToggleMapGitDiff={toggleMapGitDiff}
                  onAddWorkspace={() => void handleAddWorkspace()}
                  onOpenBoard={() => screens.push("board")}
                  onOpenCloud={() => screens.push("cloud")}
                  onOpenAssignments={() => screens.push("assignments")}
                  onOpenStrategy={() => screens.push("strategy")}
                  onOpenTeamService={() => screens.push("team-service")}
                  onResumeTutorial={resumeMission}
                  workspaceLoadError={workspaceLoadError}
                  onNewIsolatedAgent={(workspaceId) => {
                    void (async () => {
                      try {
                        const isolated = await createIsolatedWorkspace(workspaceId);
                        const entries = await refreshWorkspaces();
                        if (entries?.some((entry) => entry.id === isolated.id)) {
                          await beginThreadFromWorkspace(isolated);
                        }
                      } catch (error) {
                        await message(error instanceof Error ? error.message : String(error), {
                          title: "Isolated checkout",
                          kind: "error",
                        });
                      }
                    })();
                  }}
                  onNewThreadInWorkspace={async (workspaceId) => {
                    const w = workspaces.find((entry) => entry.id === workspaceId);
                    if (!w) {
                      return;
                    }
                    await beginThreadFromWorkspace(w);
                  }}
                  onNewThreadInActiveWorkspace={handleNewThreadInActiveWorkspace}
                  onRemoveWorkspace={handleRemoveWorkspace}
                  onArchiveThread={(workspaceId, threadId) => {
                    provisionalThreadIdsRef.current.delete(threadId);
                    removeThread(workspaceId, threadId);
                  }}
                  onFocusWorkspace={selectWorkspace}
                  onConnectWorkspace={handleConnectWorkspaceFromMap}
                  mapGitDiffOpen={treePanelOpen}
                  treePanelOpen={treePanelOpen}
                  gitPanelMode={gitPanelMode}
                  onGitPanelModeChange={setGitPanelMode}
                  onToggleInspector={toggleThreadDock}
                  onJumpWorkspace={(i) => {
                    const sorted = sortWorkspacesForMap(workspaces);
                    const w = sorted[i];
                    if (w) {
                      selectWorkspace(w.id);
                    }
                  }}
                  onClearThreadSelection={dismissMapOverlaysOrSelection}
                  onApprovalDecision={handleApprovalDecision}
                  gitTreeBody={gitTreeBody}
                  gitDiffChangedFileCount={gitStatus.files.length}
                  threadDock={
                    !threadDockOpen || !threadDockContent ? null : (
                      <div
                        ref={threadDockRef}
                        className="cc-thread-dock"
                        data-cc-onboarding="thread-dock"
                      >
                        {threadDockContent}
                      </div>
                    )
                  }
                />
            </div>

            {!deckFirstRunDone ? (
              <MapOnboardingCoach
                onDismiss={markDeckFirstRunComplete}
                onStepChange={onMapOnboardingStepChange}
                shellLayoutKey={`${treePanelOpen}-${threadDockCollapsed}-${String(coachEventLogExpanded ?? "u")}`}
                onAddProject={() => void handleAddWorkspaceFromTour()}
                workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))}
                onPickWorkspace={(id) => {                  selectWorkspace(id);
                  markDeckFirstRunComplete();
                }}
              />
            ) : null}

            {debugShellMounted ? (
              <Suspense fallback={null}>
                <DebugPanel
                  entries={debugEntries}
                  isOpen={debugOpen}
                  viewMode={debugViewMode}
                  onViewModeChange={setDebugViewMode}
                  onClose={hideDebugPanel}
                  onClear={clearDebugEntries}
                  onCopy={handleCopyDebug}
                  activeWorkspaceId={activeWorkspaceId}
                />
              </Suspense>
            ) : null}
          </>
        ) : null}
        {screens.isOpen("board") ? (
          <Suspense fallback={null}>
            <BoardPanel
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              teamAvailable={Boolean(appSettings?.caretServiceUrl)}
              onClose={() => screens.close("board")}
              onOpenTeamService={() => screens.push("team-service")}
              isTop={screens.isTop("board")}
              onDraftAgent={draftAgentFromBoard}
            />
          </Suspense>
        ) : null}
        {screens.isOpen("cloud") ? (
          <Suspense fallback={null}>
            <CloudAgentsPanel
              onClose={() => screens.close("cloud")}
              isTop={screens.isTop("cloud")}
            />
          </Suspense>
        ) : null}
        {screens.isOpen("assignments") ? (
          <Suspense fallback={null}>
            <AssignmentsPanel
            onClose={() => screens.close("assignments")}
            workspaces={workspaces}
              isTop={screens.isTop("assignments")}
            />
          </Suspense>
        ) : null}
        {screens.isOpen("team-service") ? (
          <Suspense fallback={null}>
            <TeamServicePanel
              onClose={() => screens.close("team-service")}
              appSettings={appSettings ?? null}
              workspaceId={activeWorkspaceId}
              onSettingsPatch={async (patch) => {
                if (!await applyAppSettingsPatch(patch)) {
                  throw new Error("Could not save the team service settings.");
                }
              }}
              isTop={screens.isTop("team-service")}
            />
          </Suspense>
        ) : null}
        <FeedbackLayer strength={feedbackStrength} />
        {screens.isOpen("strategy") ? (
          <Suspense fallback={null}>
            <StrategyHud
              onClose={() => screens.close("strategy")}
              workspaces={workspaces}
              feedbackStrength={feedbackStrength}
              onFeedbackStrengthChange={(next) =>
                void applyAppSettingsPatch({ feedbackStrength: next })
              }
              onOpenAssignments={() => screens.push("assignments")}
              isTop={screens.isTop("strategy")}
            />
          </Suspense>
        ) : null}
      </section>
    </div>
  );
}

function App() {
  const windowLabel = useWindowLabel();
  if (windowLabel === "about") {
    return <AboutView />;
  }
  return <CursorAppShell />;
}

export default App;
