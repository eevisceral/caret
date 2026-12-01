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
import { message } from "@tauri-apps/plugin-dialog";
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
  cancelDictation,
  getAgentCliVersion,
  getDictationModelStatus,
  gitCheckoutLocalBranch,
  listGitLocalBranches,
  removeDictationModel,
  runAgentCliUpdate,
  startDictation,
  stopDictation,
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
  } = useModels({
    activeWorkspace,
    onDebug: addDebugEntry,
    savedComposerModelId: appSettings?.lastComposerModelId ?? null,
  });

  const persistComposerSessionPrefs = useCallback(
    async (patch: {
      lastComposerModelId?: string | null;
    }) => {
      await applyAppSettingsPatch(patch);
    },
    [applyAppSettingsPatch],
  );

  const handleCommitComposerCursorApiKey = useCallback(
    (value: string | null) => {
      void applyAppSettingsPatch({
        cursorCloudApiKey: value && value.trim() ? value.trim() : null,
      });
    },
    [applyAppSettingsPatch],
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
    try {
      await removeWorkspace(workspaceId);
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

  useEffect(() => {
    if (!activeThreadId || isProcessing || isReviewing) {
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
            cursorApiKey={appSettings?.cursorCloudApiKey ?? ""}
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
      appSettings?.cursorCloudApiKey,
      authFailureMessage,
      canInterrupt,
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
                  workspaceLoadError={workspaceLoadError}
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
                onPickWorkspace={(id) => {
                  selectWorkspace(id);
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
