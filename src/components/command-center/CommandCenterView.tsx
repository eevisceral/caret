import {
  ControlButton,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useNodesState,
  useReactFlow,
  useStoreApi,
  type Node,
  type OnNodesChange,
  type FitViewOptions,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { CaretDotLoader } from "@/components/CaretDotLoader";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type {
  ApprovalRequest,
  CommandMapNodePosition,
  CommandMapWaypoint,
  ConversationItem,
  ThemePreference,
  ThreadSummary,
  ThreadStatus,
  ThreadTokenUsage,
  TurnPlan,
  WorkspaceInfo,
  WorkspaceSettings,
} from "../../types";
import {
  isCommandCenterHotkeySuppressedTarget,
  useCommandCenterHotkeys,
} from "../../hooks/useCommandCenterHotkeys";
import { usePrefersReducedMotion } from "../../hooks/usePrefersReducedMotion";
import { usePersistedEventLogPanelWidth } from "../../hooks/usePersistedEventLogPanelWidth";
import { usePersistedTreePanelWidth } from "../../hooks/usePersistedTreePanelWidth";
import {
  agentUnitFlowTopLeftForLandCell,
  agentUnitLocalTopLeftForLandCell,
  layoutNewThreadPositions,
  makeFlowNodeId,
  makeWaypointFlowId,
  mergeCommandPositions,
  parseFlowNodeId,
  parseWaypointFlowId,
  mapFlowTranslateExtent,
  pruneCommandMapPositions,
  sortWorkspacesForMap,
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
  flowIslandFrameForZoneIndex,
  zoneIndexByIslandFrameHit,
  zoneOriginForIndex,
  workspaceDeckDimensions,
  workspaceZoneIndexForFlowPoint,
  type ThreadOrderEntry,
} from "../../utils/commandMapLayout";
import { cycleThemePreference, themePreferenceLabel } from "../../utils/cycleThemePreference";
import { hashStringToUint32 } from "../../utils/hashStringToUint32";
import { pirateMapIdleGid } from "../../utils/pirateAgentIdentity";
import { isMacPlatform } from "../../utils/platformPaths";
import { buildIslandLandFromSeed, firstFullSandfloorCellInModel } from "./pirates/islandLandGrid";
import { pickOpenInteriorSpawnCell, snapAgentUnitLocalToLandCell } from "./pirates/islandSpawnCells";
import { PirateMapWorldShell } from "./pirates/PirateMapWorldShell";
import { PirateSeaLayer } from "./pirates/PirateSeaLayer";
import { AgentUnitNode } from "./AgentUnitNode";
import { CommandBar } from "./CommandBar";
import {
  activeToolCountFromItems,
  agentUnitIsBusy,
  approvalThreadId,
  approvalForThread,
  buildGlobalCommandCenterTriageRows,
  deriveUnitSituation,
  deriveWorkspaceZoneSituationFromThreads,
  lastConversationItemIndicatesFailure,
  lastPreviewFromItems,
  threadSurfaceSignature,
  minimapClassNameForSituation,
  minimapColorForSituation,
  minimapZoneFootprintColor,
  planProgressPercent,
  planStepProgressLabel,
  resolveCommandApprovalTarget,
} from "./commandCenterDerive";
import type {
  AgentUnitNodeData,
  AgentUnitNodeType,
  CommandCenterFlowNode,
  MapWaypointNodeData,
  MapWaypointNodeType,
  MapZoneMinimapNodeData,
  MapZoneMinimapNodeType,
  UnitSituation,
  WorkspaceMapIslandData,
} from "./commandCenterTypes";
import {
  MAP_AGENT_SKULL_NODE_HEIGHT,
  MAP_AGENT_SKULL_NODE_WIDTH,
  mapFigureModeForAgent,
  shouldHidePersistedAgentOnMap,
} from "./mapAgentFigureMode";
import { EventLogPanel, type TriageFilter } from "./EventLogPanel";
import { TreePanel } from "./TreePanel";
import { CommandPalette } from "./CommandPalette";
import { MapWaypointNode } from "./MapWaypointNode";
import { MapZoneMinimapNode } from "./MapZoneMinimapNode";
import {
  CommandMinimapDock,
  getDefaultCommandMinimapModeForWorkspaceCount,
  loadCommandMinimapDockState,
} from "./CommandMinimapDock";
import { MapAgentFiguresLayer } from "./pirates/MapAgentFiguresLayer";
import { WorkspaceIslandsMapLayer } from "./pirates/WorkspaceIslandsMapLayer";
import { CommandCenterScorefeedOverlay } from "./CommandCenterScorefeedOverlay";
import {
  ThemeToggleMonitorIcon,
  ThemeToggleMoonIcon,
  ThemeToggleSunIcon,
} from "../ThemeCornerToggle";
import { MapPaneContextMenu } from "./MapPaneContextMenu";
import { MapThreadContextMenu } from "./MapThreadContextMenu";
import { MapWorkspaceContextMenu } from "./MapWorkspaceContextMenu";
import { MapWaypointContextMenu } from "./MapWaypointContextMenu";
import {
  MAP_FIT,
  MAP_VIEW_MAX_ZOOM,
  mapFitAllExtentRect,
  mapFitAllViewOptions,
  mapFitPaddingForWorkspaceCount,
  mapFitViewOptions,
  mapMinZoomFloorForWorkspaceCount,
  scheduleLayoutFrame,
  snapViewportTranslation,
  viewportToFitFlowRect,
} from "./commandMapFraming";

const GLOBAL_VP_KEY = "caret.globalCommandViewport.v1";
/** "1" = triage rail open, "0" = collapsed; missing key → open. */
const EVENT_LOG_EXPANDED_KEY = "caret.cc.eventLogExpanded.v1";

/** Persisted Active / Waiting / Done tab for the agent triage rail. */
const TRIAGE_FILTER_STORAGE_KEY = "caret.cc.commandCenterTriageFilter.v1";

function readInitialTriageFilter(): TriageFilter {
  if (typeof window === "undefined") {
    return "active";
  }
  try {
    const v = localStorage.getItem(TRIAGE_FILTER_STORAGE_KEY);
    if (v === "active" || v === "waiting" || v === "completed") {
      return v;
    }
  } catch {
    /* ignore */
  }
  return "active";
}

function readInitialEventLogCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const v = localStorage.getItem(EVENT_LOG_EXPANDED_KEY);
    if (v === null) {
      return false;
    }
    return v !== "1";
  } catch {
    return false;
  }
}

/** Prefix for zone footprint nodes; must not use `::` (see `parseFlowNodeId`). */
const MAP_ZONE_FLOW_ID_PREFIX = "__ccMapZone__";

const nodeTypes = {
  agentUnit: AgentUnitNode,
  mapWaypoint: MapWaypointNode,
  mapZoneMinimap: MapZoneMinimapNode,
};

export type CommandCenterViewProps = {
  colorMode: "light" | "dark";
  workspaces: WorkspaceInfo[];
  threadsByWorkspace: Record<string, ThreadSummary[]>;
  itemsByThread: Record<string, ConversationItem[]>;
  threadStatusById: Record<string, ThreadStatus>;
  tokenUsageByThread: Record<string, ThreadTokenUsage>;
  planByThread: Record<string, TurnPlan | null>;
  threadListLoadingByWorkspace: Record<string, boolean>;
  threadListErrorByWorkspace: Record<string, string | null>;
  /** Live turn diff from app-server `turn/diff/updated`, keyed by thread id. */
  turnDiffByThread: Record<string, string>;
  approvals: ApprovalRequest[];
  modelBadge: string;
  activeWorkspaceId: string | null;
  activeThreadId: string | null;
  onSelectThread: (workspaceId: string, threadId: string) => void;
  onUpdateWorkspaceSettings: (workspaceId: string, settings: WorkspaceSettings) => void;
  onOpenInspectorChat: () => void;
  onOpenInspectorDiff: () => void;
  /** Pick a folder and register another workspace (map-integrated). */
  onAddWorkspace?: () => void;
  /** Open the recurring-assignments panel (palette + panel). */
  onOpenBoard?: () => void;
  onOpenCloud?: () => void;
  onOpenAssignments?: () => void;
  /** Open the strategy HUD (palette + goal banner). */
  onOpenStrategy?: () => void;
  /** Re-show the mission strip (tutorial). */
  onResumeTutorial?: () => void;
  /** Open the team-service control plane. */
  onOpenTeamService?: () => void;
  workspaceLoadError?: string | null;
  /** Map workspace zone / thread card context: start a new agent thread. */
  onNewIsolatedAgent?: (workspaceId: string) => void;
  onNewThreadInWorkspace?: (workspaceId: string) => void | Promise<void>;
  /** New agent in the map-focused workspace (keyboard N from map). */
  onNewThreadInActiveWorkspace?: () => void | Promise<void>;
  onRemoveWorkspace?: (workspaceId: string) => void | Promise<void>;
  onArchiveThread?: (workspaceId: string, threadId: string) => void | Promise<void>;
  /** Focus this workspace in the shell (toolbar, dock) without changing thread. */
  onFocusWorkspace?: (workspaceId: string) => void;
  onConnectWorkspace?: (workspace: WorkspaceInfo) => void | Promise<void>;
  /** Working tree (git) left panel open — Changes toggle pressed state. */
  mapGitDiffOpen?: boolean;
  /** Toggle Changes panel (open ↔ close). */
  onToggleMapGitDiff?: () => void;
  treePanelOpen?: boolean;
  /** Changes panel top-level view: file changes vs commit history. */
  gitPanelMode?: "diff" | "log";
  onGitPanelModeChange?: (mode: "diff" | "log") => void;
  /** Git diff / history (rendered in left Changes panel). */
  gitTreeBody?: ReactNode;
  /** Working-tree file count for the Diff tab badge (same pattern as Triage tab counts). */
  gitDiffChangedFileCount?: number;
  onToggleInspector?: () => void;
  /** When false, the under-map thread dock is hidden. */
  threadDockExpanded?: boolean;
  onJumpWorkspace?: (index: number) => void;
  /** Clear map selection (e.g. Esc); should clear active thread in parent when applicable. */
  onClearThreadSelection?: () => void;
  onApprovalDecision: (request: ApprovalRequest, decision: "accept" | "decline") => void;
  /** Transcript + composer (under map) — right rail is triage only. */
  threadDock?: ReactNode;
  /** Git branch for the active workspace, shown on its map zone. */
  mapContextBranch?: string;
  hasDebugAlerts?: boolean;
  /** Map toolbar: open/hide debug strip (PTYs stay alive while hidden). */
  debugPanelOpen?: boolean;
  onToggleDebug?: () => void;
  /**
   * Handle Escape before map clear (e.g. parent hides debug first).
   * Return true if consumed.
   */
  onEscapePriority?: () => boolean;
  /** Persisted theme preference; map control cycles system → light → dark. */
  themePreference: ThemePreference;
  onSetThemePreference: (theme: ThemePreference) => void;
  /**
   * When set, controls the triage rail expanded vs collapsed (e.g. first-run tour).
   * When omitted, rail state is internal + persisted via localStorage.
   */
  eventLogExpanded?: boolean;
};

function CommandCenterFlow(props: CommandCenterViewProps) {
  const {
    colorMode,
    workspaces,
    threadsByWorkspace,
    itemsByThread,
    threadStatusById,
    tokenUsageByThread,
    planByThread,
    threadListLoadingByWorkspace,
    threadListErrorByWorkspace,
    turnDiffByThread,
    approvals,
    modelBadge,
    activeWorkspaceId,
    activeThreadId,
    onSelectThread,
    onUpdateWorkspaceSettings,
    onOpenInspectorChat,
    onOpenInspectorDiff,
    onAddWorkspace,
    onOpenBoard,
    onOpenCloud,
    onOpenAssignments,
    onOpenStrategy,
    onOpenTeamService,
    onResumeTutorial,
    workspaceLoadError = null,
    onNewThreadInWorkspace,
    onNewIsolatedAgent,
    onNewThreadInActiveWorkspace,
    onRemoveWorkspace,
    onArchiveThread,
    onFocusWorkspace,
    onConnectWorkspace,
    mapGitDiffOpen = true,
    onToggleMapGitDiff,
    treePanelOpen = true,
    gitPanelMode = "diff",
    onGitPanelModeChange,
    gitTreeBody,
    gitDiffChangedFileCount = 0,
    onToggleInspector,
    threadDockExpanded = true,
    onJumpWorkspace,
    onClearThreadSelection,
    onApprovalDecision,
    threadDock,
    mapContextBranch,
    hasDebugAlerts = false,
    debugPanelOpen = false,
    onToggleDebug,
    onEscapePriority,
    themePreference,
    onSetThemePreference,
    eventLogExpanded: eventLogExpandedProp,
  } = props;

  const { fitView, setViewport, getViewport, getNodes, screenToFlowPosition, zoomIn, zoomOut } =
    useReactFlow();
  const flowStore = useStoreApi();
  const prefersReducedMotion = usePrefersReducedMotion();

  const deckRef = useRef<HTMLDivElement>(null);
  const [mapPatternGap, setMapPatternGap] = useState(32);
  const [mapNowMs, setMapNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setMapNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const root = deckRef.current;
    if (!root || typeof ResizeObserver === "undefined") {
      return;
    }
    const apply = (width: number) => {
      setMapPatternGap(width < 480 ? 24 : width < 720 ? 28 : 34);
    };
    apply(root.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? root.getBoundingClientRect().width;
      apply(w);
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  const workspacesSorted = useMemo(() => sortWorkspacesForMap(workspaces), [workspaces]);

  /**
   * Technical floor from pane width (must stay low for 7+ zones / huge fits).
   * For 0–6 zones, also apply {@link mapMinZoomFloorForWorkspaceCount} so scroll zoom cannot
   * shrink the chart into a tiny island in an empty ocean.
   */
  const mapMinZoomPaneBase = mapPatternGap <= 28 ? 0.2 : 0.15;
  const mapMinZoomAestheticFloor =
    workspacesSorted.length === 0
      ? mapMinZoomFloorForWorkspaceCount(0)
      : workspacesSorted.length > 6
        ? mapMinZoomPaneBase
        : mapMinZoomFloorForWorkspaceCount(workspacesSorted.length);
  const mapMinZoom = Math.max(mapMinZoomPaneBase, mapMinZoomAestheticFloor);
  const mapFitFrameOpts = useMemo(
    () => mapFitViewOptions(MAP_FIT.frame, mapMinZoom),
    [mapMinZoom],
  );
  const mapFitFirstOpenOpts = useMemo(
    () => mapFitViewOptions(MAP_FIT.firstOpen, mapMinZoom),
    [mapMinZoom],
  );

  const runFit = useCallback(
    async (opts: FitViewOptions): Promise<boolean> => {
      let ok = await fitView(opts);
      if (ok) {
        const v = getViewport();
        const s = snapViewportTranslation(v.x, v.y);
        if (Math.abs(s.x - v.x) > 1e-4 || Math.abs(s.y - v.y) > 1e-4) {
          void setViewport({ x: s.x, y: s.y, zoom: v.zoom }, { duration: 0 });
        }
        return ok;
      }
      await new Promise<void>((r) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            r();
          });
        });
      });
      ok = await fitView(opts);
      if (ok) {
        const v = getViewport();
        const s = snapViewportTranslation(v.x, v.y);
        if (Math.abs(s.x - v.x) > 1e-4 || Math.abs(s.y - v.y) > 1e-4) {
          void setViewport({ x: s.x, y: s.y, zoom: v.zoom }, { duration: 0 });
        }
      }
      return ok;
    },
    [fitView, getViewport, setViewport],
  );

  const flowWrapRef = useRef<HTMLDivElement>(null);
  /**
   * Mod+/ / Mod+1–9 already run `setViewportToIsland` after `onJumpWorkspace`; skip the
   * `activeWorkspaceId` camera effect so it doesn’t snap `duration:0` or run `fitView` in parallel.
   */
  const mapWorkspaceCycleSkipCameraSyncRef = useRef(false);
  /**
   * Bumps whenever workspace camera logic runs or the user hops via Mod+/ / Mod+arrows / minimap. In-flight
   * `fitView` from an older generation must not win after `setViewportToIsland` (e.g. single-
   * workspace Mod+W does not re-run the effect, so `cancelled` alone never fires).
   */
  const cameraFitGenerationRef = useRef(0);
  /**
   * After Mod workspace hops / minimap, sidebar or thread dock can expand (first workspace pick) and the
   * pane ResizeObserver debounce would call `fitAllWorkspacesInView`, undoing island framing.
   */
  const mapCameraHopSuppressResizeRefitUntilRef = useRef(0);
  /** Skip debounced resize refit while dragging nodes (tradeoff: pane resize during drag won’t refit until drag ends). */
  const isNodeDragActiveRef = useRef(false);
  const resizeRefitDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** If `fitView` cannot measure node bounds, center the camera on the island rect for this zone. */
  const setViewportToIsland = useCallback(
    (zoneIndex: number, padding: number, duration: number) => {
      const { width: sw, height: sh } = flowStore.getState();
      const wrap = flowWrapRef.current;
      const pw = sw > 0 ? sw : wrap?.clientWidth ?? 800;
      const ph = sh > 0 ? sh : wrap?.clientHeight ?? 600;
      void setViewport(
        viewportToFitFlowRect(
          flowIslandFrameForZoneIndex(zoneIndex),
          pw,
          ph,
          mapMinZoom,
          MAP_VIEW_MAX_ZOOM,
          padding,
        ),
        { duration },
      );
    },
    [setViewport, mapMinZoom, flowStore],
  );

  const {
    widthPx: treePanelWidthPx,
    onResizePointerDown: onTreePanelResizePointerDown,
    onResizePointerMove: onTreePanelResizePointerMove,
    onResizePointerUp: onTreePanelResizePointerUp,
    onResizeLostPointerCapture: onTreePanelResizeLostPointerCapture,
  } = usePersistedTreePanelWidth();

  const {
    widthPx: eventLogPanelWidthPx,
    onResizePointerDown: onEventLogPanelResizePointerDown,
    onResizePointerMove: onEventLogPanelResizePointerMove,
    onResizePointerUp: onEventLogPanelResizePointerUp,
    onResizeLostPointerCapture: onEventLogPanelResizeLostPointerCapture,
  } = usePersistedEventLogPanelWidth();

  const treeRailVisible = treePanelOpen && gitTreeBody != null;
  const deckSplitStyle = useMemo((): CSSProperties => {
    const s: Record<string, string> = {
      /* Persisted width: only affects layout when log is open (panel + minimap use the var). */
      "--cc-event-log-gutter": `${eventLogPanelWidthPx}px`,
    };
    if (treeRailVisible) {
      s["--cc-tree-gutter"] = `${treePanelWidthPx}px`;
    }
    return s as CSSProperties;
  }, [treeRailVisible, treePanelWidthPx, eventLogPanelWidthPx]);

  const mapTranslateExtent = useMemo(
    () => mapFlowTranslateExtent(workspacesSorted.length),
    [workspacesSorted.length],
  );

  const mapReactiveFitPadding = useMemo(
    () => mapFitPaddingForWorkspaceCount(workspacesSorted.length),
    [workspacesSorted.length],
  );

  const mapFitAllOpts = useMemo(
    () => mapFitAllViewOptions(mapReactiveFitPadding, mapMinZoom, 240),
    [mapReactiveFitPadding, mapMinZoom],
  );
  const fitAllWorkspacesInView = useCallback(
    (opts?: { duration?: number }) => {
      const rect = mapFitAllExtentRect(workspacesSorted.length, getNodes() as Node[]);
      if (!rect) {
        return;
      }
      const { width: sw, height: sh } = flowStore.getState();
      const wrap = flowWrapRef.current;
      const pw = sw > 0 ? sw : wrap?.clientWidth ?? 800;
      const ph = sh > 0 ? sh : wrap?.clientHeight ?? 600;
      const d = opts?.duration ?? mapFitAllOpts.duration;
      void setViewport(
        viewportToFitFlowRect(rect, pw, ph, mapMinZoom, MAP_VIEW_MAX_ZOOM, mapReactiveFitPadding),
        { duration: prefersReducedMotion ? 0 : d },
      );
    },
    [
      getNodes,
      flowStore,
      workspacesSorted.length,
      mapFitAllOpts,
      mapReactiveFitPadding,
      mapMinZoom,
      prefersReducedMotion,
      setViewport,
    ],
  );
  const fitAllWorkspacesInViewRef = useRef(fitAllWorkspacesInView);
  fitAllWorkspacesInViewRef.current = fitAllWorkspacesInView;

  const workspacesSortedRef = useRef(workspacesSorted);
  workspacesSortedRef.current = workspacesSorted;
  const lastAgentFilePosRef = useRef(new Map<string, { x: number; y: number }>());

  const layoutEpoch = useMemo(
    () =>
      workspacesSorted
        .map((w) => {
          const t = threadsByWorkspace[w.id] ?? [];
          return `${w.id}:${t.map((x) => x.id).join(",")}`;
        })
        .join("|"),
    [workspacesSorted, threadsByWorkspace],
  );

  useEffect(() => {
    for (const ws of workspacesSorted) {
      const threads = threadsByWorkspace[ws.id] ?? [];
      const positions = ws.settings.commandMap?.nodePositions ?? {};
      const validIds = new Set(threads.map((t) => t.id));
      const pruned = pruneCommandMapPositions(positions, validIds);
      if (Object.keys(pruned).length !== Object.keys(positions).length) {
        onUpdateWorkspaceSettings(ws.id, {
          ...ws.settings,
          commandMap: {
            ...ws.settings.commandMap,
            nodePositions: pruned,
          },
        });
      }
    }
  }, [layoutEpoch, workspacesSorted, threadsByWorkspace, onUpdateWorkspaceSettings]);

  useEffect(() => {
    for (const ws of workspacesSorted) {
      const threads = threadsByWorkspace[ws.id] ?? [];
      const positions = ws.settings.commandMap?.nodePositions ?? {};
      const validIds = new Set(threads.map((t) => t.id));
      const orderedThreadPairs: ThreadOrderEntry[] = threads.map((t) => ({
        workspaceId: ws.id,
        threadId: t.id,
      }));
      const pruned = pruneCommandMapPositions(positions, validIds);
      const laid = layoutNewThreadPositions(orderedThreadPairs, pruned);
      if (Object.keys(laid).length === 0) {
        continue;
      }
      const merged = mergeCommandPositions(pruned, laid);
      const same =
        Object.keys(merged).length === Object.keys(pruned).length &&
        Object.entries(merged).every(([id, pos]) => {
          const p = pruned[id];
          return (
            p &&
            Math.abs(p.x - pos.x) < 0.5 &&
            Math.abs(p.y - pos.y) < 0.5
          );
        });
      if (same) {
        continue;
      }
      onUpdateWorkspaceSettings(ws.id, {
        ...ws.settings,
        commandMap: {
          ...ws.settings.commandMap,
          nodePositions: merged,
        },
      });
    }
  }, [layoutEpoch, workspacesSorted, threadsByWorkspace, onUpdateWorkspaceSettings]);

  useEffect(() => {
    for (const ws of workspacesSorted) {
      if (ws.settings.commandMap?.islandSeed != null) {
        continue;
      }
      onUpdateWorkspaceSettings(ws.id, {
        ...ws.settings,
        commandMap: {
          nodePositions: ws.settings.commandMap?.nodePositions ?? {},
          viewport: ws.settings.commandMap?.viewport,
          waypoints: ws.settings.commandMap?.waypoints,
          islandSeed: hashStringToUint32(`island|${ws.id}`),
        },
      });
    }
  }, [workspacesSorted, onUpdateWorkspaceSettings]);

  const prevWorkspaceCountRef = useRef(workspacesSorted.length);
  useEffect(() => {
    const prev = prevWorkspaceCountRef.current;
    const next = workspacesSorted.length;
    prevWorkspaceCountRef.current = next;
    if (next === 0 || prev === next) {
      return;
    }
    scheduleLayoutFrame(() => {
      fitAllWorkspacesInViewRef.current();
    });
  }, [workspacesSorted.length]);

  const lastFlowWrapSizeRef = useRef<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const wrap = flowWrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") {
      return;
    }
    const scheduleRefit = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const prevSize = lastFlowWrapSizeRef.current;
      if (!prevSize) {
        lastFlowWrapSizeRef.current = { w, h };
        return;
      }
      if (Math.abs(prevSize.w - w) < 1 && Math.abs(prevSize.h - h) < 1) {
        return;
      }
      lastFlowWrapSizeRef.current = { w, h };
      if (resizeRefitDebounceRef.current) {
        clearTimeout(resizeRefitDebounceRef.current);
      }
      resizeRefitDebounceRef.current = setTimeout(() => {
        resizeRefitDebounceRef.current = null;
        if (workspacesSortedRef.current.length === 0) {
          return;
        }
        if (isNodeDragActiveRef.current) {
          return;
        }
        if (performance.now() < mapCameraHopSuppressResizeRefitUntilRef.current) {
          return;
        }
        fitAllWorkspacesInViewRef.current();
      }, 120);
    };
    const ro = new ResizeObserver(scheduleRefit);
    ro.observe(wrap);
    scheduleRefit();
    return () => {
      ro.disconnect();
      if (resizeRefitDebounceRef.current) {
        clearTimeout(resizeRefitDebounceRef.current);
        resizeRefitDebounceRef.current = null;
      }
      lastFlowWrapSizeRef.current = null;
    };
  }, []);

  const [nodes, setNodes] = useNodesState<CommandCenterFlowNode>([]);
  const selectedId = useMemo(
    () =>
      activeWorkspaceId && activeThreadId
        ? makeFlowNodeId(activeWorkspaceId, activeThreadId)
        : null,
    [activeWorkspaceId, activeThreadId],
  );

  const commandTargetApproval = useMemo(
    () =>
      resolveCommandApprovalTarget({
        approvals,
        selectedWorkspaceId: activeWorkspaceId,
        selectedThreadId: activeThreadId,
      }),
    [approvals, activeWorkspaceId, activeThreadId],
  );

  const [internalLogCollapsed, setInternalLogCollapsed] = useState(readInitialEventLogCollapsed);
  /** Synchronous during onboarding so the log rail mounts in the same commit as the coach step. */
  const logCollapsed =
    typeof eventLogExpandedProp === "boolean"
      ? !eventLogExpandedProp
      : internalLogCollapsed;

  useLayoutEffect(() => {
    if (typeof eventLogExpandedProp !== "boolean") {
      return;
    }
    setInternalLogCollapsed(!eventLogExpandedProp);
  }, [eventLogExpandedProp]);
  const [triageFilter, setTriageFilter] = useState<TriageFilter>(() => readInitialTriageFilter());
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(null);
  const [waypointContextMenu, setWaypointContextMenu] = useState<{
    x: number;
    y: number;
    workspaceId: string;
    waypointId: string;
    label: string;
  } | null>(null);
  const [workspaceMapMenu, setWorkspaceMapMenu] = useState<{
    x: number;
    y: number;
    workspaceId: string;
  } | null>(null);
  const [threadMapMenu, setThreadMapMenu] = useState<{
    x: number;
    y: number;
    workspaceId: string;
    threadId: string;
  } | null>(null);
  const minimapInitRef = useRef<ReturnType<typeof loadCommandMinimapDockState> | null>(null);
  if (minimapInitRef.current === null) {
    minimapInitRef.current = loadCommandMinimapDockState(workspacesSorted.length);
  }
  const [minimapDock, setMinimapDock] = useState(() => minimapInitRef.current!.dock);
  const [minimapPersist, setMinimapPersist] = useState(() => minimapInitRef.current!.persist);
  const [isPanModifierDown, setIsPanModifierDown] = useState(false);

  useEffect(() => {
    if (minimapPersist) {
      return;
    }
    const next = getDefaultCommandMinimapModeForWorkspaceCount(workspacesSorted.length);
    setMinimapDock((d) => (d.mode === next ? d : { ...d, mode: next }));
  }, [workspacesSorted.length, minimapPersist]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        // Map "hold Space to pan" only for **plain** Space. Modifier chords (e.g. ⌃⌥Space for
        // dictation in the thread dock) must not get preventDefault here or the chord breaks.
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
          return;
        }
        if (isCommandCenterHotkeySuppressedTarget(event.target)) {
          return;
        }
        if (!event.repeat) {
          event.preventDefault();
        }
        setIsPanModifierDown(true);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
          return;
        }
        if (isCommandCenterHotkeySuppressedTarget(event.target)) {
          return;
        }
        setIsPanModifierDown(false);
      }
    };
    const onBlur = () => {
      setIsPanModifierDown(false);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const dismissMapChromeMenus = useCallback(() => {
    setPaneMenu(null);
    setWaypointContextMenu(null);
    setWorkspaceMapMenu(null);
    setThreadMapMenu(null);
  }, []);

  const deleteWaypoint = useCallback(
    (workspaceId: string, waypointId: string) => {
      const w = workspacesSorted.find((x) => x.id === workspaceId);
      if (!w) {
        return;
      }
      const prev = w.settings.commandMap?.waypoints ?? [];
      onUpdateWorkspaceSettings(workspaceId, {
        ...w.settings,
        commandMap: {
          ...w.settings.commandMap,
          nodePositions: w.settings.commandMap?.nodePositions ?? {},
          waypoints: prev.filter((wp) => wp.id !== waypointId),
        },
      });
      dismissMapChromeMenus();
    },
    [workspacesSorted, onUpdateWorkspaceSettings, dismissMapChromeMenus],
  );

  const onNodeContextMenu = useCallback((e: ReactMouseEvent, node: Node) => {
    if (node.type === "mapWaypoint") {
      e.preventDefault();
      e.stopPropagation();
      setPaneMenu(null);
      setWorkspaceMapMenu(null);
      setThreadMapMenu(null);
      const d = node.data as MapWaypointNodeData;
      setWaypointContextMenu({
        x: e.clientX,
        y: e.clientY,
        workspaceId: d.workspaceId,
        waypointId: d.waypointId,
        label: d.label,
      });
      return;
    }
    if (node.type === "agentUnit") {
      e.preventDefault();
      e.stopPropagation();
      setPaneMenu(null);
      setWaypointContextMenu(null);
      setWorkspaceMapMenu(null);
      const d = node.data as AgentUnitNodeData;
      setThreadMapMenu({
        x: e.clientX,
        y: e.clientY,
        workspaceId: d.workspaceId,
        threadId: d.threadId,
      });
    }
  }, []);

  const onToggleThreadList = useCallback(() => {
    if (typeof eventLogExpandedProp === "boolean") {
      return;
    }
    setInternalLogCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(EVENT_LOG_EXPANDED_KEY, next ? "0" : "1");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, [eventLogExpandedProp]);

  const cycleTriageFilter = useCallback(() => {
    setTriageFilter((f) =>
      f === "active" ? "waiting" : f === "waiting" ? "completed" : "active",
    );
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(TRIAGE_FILTER_STORAGE_KEY, triageFilter);
    } catch {
      /* ignore */
    }
  }, [triageFilter]);

  const cycleGitTreeMode = useCallback(() => {
    if (!onGitPanelModeChange) {
      return;
    }
    onGitPanelModeChange(gitPanelMode === "diff" ? "log" : "diff");
  }, [gitPanelMode, onGitPanelModeChange]);

  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  const lastCameraWorkspaceRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    /* Mod+(workspace hop) / Mod+1–9 set this before changing workspace; handle before the duplicate-workspace
     * early return so we never leave the skip flag stuck when `activeWorkspaceId` is unchanged. */
    if (mapWorkspaceCycleSkipCameraSyncRef.current) {
      mapWorkspaceCycleSkipCameraSyncRef.current = false;
      lastCameraWorkspaceRef.current = activeWorkspaceId;
      return;
    }

    if (lastCameraWorkspaceRef.current === activeWorkspaceId) {
      return;
    }
    lastCameraWorkspaceRef.current = activeWorkspaceId;

    cameraFitGenerationRef.current += 1;
    const cameraOpGen = cameraFitGenerationRef.current;

    if (!activeWorkspaceId) {
      try {
        const raw = localStorage.getItem(GLOBAL_VP_KEY);
        if (raw) {
          const v = JSON.parse(raw) as { x: number; y: number; zoom: number };
          if (
            typeof v?.x === "number" &&
            typeof v?.y === "number" &&
            typeof v?.zoom === "number"
          ) {
            const s = snapViewportTranslation(v.x, v.y);
            void setViewport({ x: s.x, y: s.y, zoom: v.zoom }, { duration: 0 });
          }
        }
      } catch {
        /* ignore */
      }
      return;
    }

    const ws = workspacesSorted.find((w) => w.id === activeWorkspaceId);
    const cv = ws?.settings.commandMap?.viewport;
    if (
      cv &&
      typeof cv.x === "number" &&
      typeof cv.y === "number" &&
      typeof cv.zoom === "number"
    ) {
      const s = snapViewportTranslation(cv.x, cv.y);
      void setViewport({ x: s.x, y: s.y, zoom: cv.zoom }, { duration: 0 });
      return;
    }

    const w = workspacesSorted.find((entry) => entry.id === activeWorkspaceId);
    if (!w) {
      return;
    }
    const wi = workspacesSorted.findIndex((e) => e.id === w.id);
    if (wi < 0) {
      return;
    }
    const threadIds = (threadsByWorkspace[w.id] ?? []).map((t) => makeFlowNodeId(w.id, t.id));
    if (threadIds.length > 0) {
      let cancelled = false;
      void (async () => {
        const ok = await runFit({
          nodes: threadIds.map((id) => ({ id })),
          ...mapFitFirstOpenOpts,
        });
        if (cancelled) {
          return;
        }
        /* `fitView` runs before we can set `cancelled`; a newer camera op may have run (Mod workspace hop
         * with same `activeWorkspaceId`, workspace effect for another id, etc.). */
        if (cameraOpGen !== cameraFitGenerationRef.current) {
          if (ok) {
            const curId = activeWorkspaceIdRef.current;
            if (curId) {
              const wiCur = workspacesSortedRef.current.findIndex((e) => e.id === curId);
              if (wiCur >= 0) {
                setViewportToIsland(wiCur, MAP_FIT.firstOpen.padding, 0);
              }
            }
          }
          return;
        }
        if (!ok) {
          setViewportToIsland(wi, MAP_FIT.firstOpen.padding, 0);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    setViewportToIsland(wi, MAP_FIT.firstOpen.padding, 0);
  }, [
    activeWorkspaceId,
    workspacesSorted,
    threadsByWorkspace,
    setViewport,
    runFit,
    mapFitFirstOpenOpts,
    setViewportToIsland,
  ]);

  const itemsSurfaceKey = useMemo(() => {
    const ids = Object.keys(itemsByThread).sort();
    let key = "";
    for (const id of ids) {
      key += `${id}:${threadSurfaceSignature(itemsByThread[id])}\n`;
    }
    return key;
  }, [itemsByThread]);

  const { workspaceMapIslands, agentUnitNodesBuilt, mapZoneNodesBuilt, agentUnitDataByFlowId } =
    useMemo(() => {
    const workspaceMapIslands: { zoneIndex: number; data: WorkspaceMapIslandData }[] = [];
    const agentUnitNodesBuilt: AgentUnitNodeType[] = [];
    const mapZoneNodesBuilt: MapZoneMinimapNodeType[] = [];
    const agentUnitDataByFlowId: Record<string, AgentUnitNodeData> = {};
    const { width, height } = workspaceDeckDimensions();
    const cmdTarget = commandTargetApproval;
    const cmdTid = cmdTarget ? approvalThreadId(cmdTarget) : null;
    const selectionMatchesCommandTarget =
      cmdTarget != null &&
      activeWorkspaceId != null &&
      activeThreadId != null &&
      cmdTarget.workspace_id === activeWorkspaceId &&
      cmdTid === activeThreadId;
    const mapKeyboardCue = cmdTarget != null && !selectionMatchesCommandTarget;
    for (let wi = 0; wi < workspacesSorted.length; wi++) {
      const ws = workspacesSorted[wi];
      const threads = threadsByWorkspace[ws.id] ?? [];
      const origin = zoneOriginForIndex(wi);
      mapZoneNodesBuilt.push({
        id: `${MAP_ZONE_FLOW_ID_PREFIX}${ws.id}`,
        type: "mapZoneMinimap",
        position: { x: origin.x, y: origin.y },
        width,
        height,
        style: { width, height, pointerEvents: "none" },
        data: { workspaceId: ws.id },
        selected: false,
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: 0,
      });
      const positions = ws.settings.commandMap?.nodePositions ?? {};
      const validIds = new Set(threads.map((t) => t.id));
      const orderedThreadPairs: ThreadOrderEntry[] = threads.map((t) => ({
        workspaceId: ws.id,
        threadId: t.id,
      }));
      const pruned = pruneCommandMapPositions(positions, validIds);
      const laid = layoutNewThreadPositions(orderedThreadPairs, pruned);
      const mergedPos = mergeCommandPositions(pruned, laid);
      const islandSeedForZone =
        ws.settings.commandMap?.islandSeed ?? hashStringToUint32(`island|${ws.id}`);
      const mapDecorSeed = hashStringToUint32(`workspace-decor|${ws.id}`);
      const land = buildIslandLandFromSeed(islandSeedForZone, width, height);

      const threadSituations: UnitSituation[] = [];
      let pendingCount = 0;
      let runningCount = 0;
      let errorCount = 0;
      let anyProcessing = false;

      for (const thread of threads) {
        const rawLocal = mergedPos[thread.id] ?? { x: 0, y: 0 };
        const hasPersistedMapPin = Object.prototype.hasOwnProperty.call(pruned, thread.id);
        const id = makeFlowNodeId(ws.id, thread.id);
        const items = itemsByThread[thread.id] ?? [];
        const st = threadStatusById[thread.id];
        const plan = planByThread[thread.id] ?? null;
        const tok = tokenUsageByThread[thread.id]?.total?.totalTokens ?? null;
        const pending = approvalForThread(approvals, ws.id, thread.id) != null;
        const isKeyboardCommandTarget =
          mapKeyboardCue &&
          cmdTid != null &&
          cmdTid === thread.id &&
          cmdTarget != null &&
          cmdTarget.workspace_id === ws.id;
        const landFallback = firstFullSandfloorCellInModel(land) ?? { tx: 0, ty: 0 };
        const wcell0 =
          pickOpenInteriorSpawnCell(
            land,
            islandSeedForZone,
            mapDecorSeed,
            hashStringToUint32(`w0|${ws.id}|${thread.id}`),
          ) ?? landFallback;
        const spawnCell =
          pickOpenInteriorSpawnCell(
            land,
            islandSeedForZone,
            mapDecorSeed,
            hashStringToUint32(`spawn|${ws.id}|${thread.id}|${islandSeedForZone}`),
          ) ?? wcell0;
        const pinnedCell = hasPersistedMapPin
          ? snapAgentUnitLocalToLandCell(rawLocal, land, islandSeedForZone, mapDecorSeed)
          : spawnCell;
        const localAnchored = agentUnitLocalTopLeftForLandCell(pinnedCell.tx, pinnedCell.ty);
        const startCell = { tx: pinnedCell.tx, ty: pinnedCell.ty };
        const position = hasPersistedMapPin
          ? { x: origin.x + localAnchored.x, y: origin.y + localAnchored.y }
          : agentUnitFlowTopLeftForLandCell(origin, spawnCell.tx, spawnCell.ty);
        const data: AgentUnitNodeData = {
          threadId: thread.id,
          workspaceId: ws.id,
          workspaceName: ws.name,
          name: thread.name,
          islandSeed: islandSeedForZone,
          mapDecorSeed,
          zoneOrigin: { x: origin.x, y: origin.y },
          startCell,
          pirateAnchoredToLand: true,
          isProcessing: st?.isProcessing ?? false,
          isReviewing: st?.isReviewing ?? false,
          hasUnread: st?.hasUnread ?? false,
          hasApprovalPending: pending,
          modelBadge,
          activeToolCount: activeToolCountFromItems(items),
          progressPercent: planProgressPercent(plan),
          planStepLabel: planStepProgressLabel(plan),
          lastMessagePreview: lastPreviewFromItems(items),
          lastActivityMs: thread.updatedAt,
          tokenTotal: tok,
          workspaceConnected: ws.connected,
          transcriptLastItemFailed: lastConversationItemIndicatesFailure(items),
          outcome: st?.outcome,
          isKeyboardCommandTarget,
          mapFigureMode: "full",
          pirateMapIdleGid: pirateMapIdleGid({
            threadId: thread.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
          }),
        };
        const situation = deriveUnitSituation(data);
        threadSituations.push(situation);
        if (pending) {
          pendingCount++;
        }
        if (agentUnitIsBusy(data)) {
          runningCount++;
          anyProcessing = true;
        }
        if (situation === "error") {
          errorCount++;
        }
        const mapFigureMode = mapFigureModeForAgent(data, hasPersistedMapPin, mapNowMs);
        const dataWithMode: AgentUnitNodeData = { ...data, mapFigureMode };
        agentUnitDataByFlowId[id] = dataWithMode;
        /* Persisted pin + 2h quiet idle: no map node (pin kept in settings for same-tile return). */
        if (shouldHidePersistedAgentOnMap(data, hasPersistedMapPin, mapNowMs)) {
          continue;
        }
        const nodeW =
          mapFigureMode === "skull" ? MAP_AGENT_SKULL_NODE_WIDTH : AGENT_UNIT_NODE_WIDTH;
        const nodeH =
          mapFigureMode === "skull" ? MAP_AGENT_SKULL_NODE_HEIGHT : AGENT_UNIT_NODE_HEIGHT;
        agentUnitNodesBuilt.push({
          id,
          type: "agentUnit",
          position,
          /* Top-level size: XYFlow minimap uses nodeHasDimensions (width/height/measured), not style alone. */
          width: nodeW,
          height: nodeH,
          style: { width: nodeW, height: nodeH },
          data: dataWithMode,
          /* App selection is `selectedId` for {@link MapAgentFiguresLayer} only. Keep `selected: false` here
           * so React Flow does not draw `.react-flow__nodesselection-rect` (grab + dotted box) on agents. */
          selected: false,
          selectable: false,
          zIndex: 1,
        });
      }

      const zoneSituation = deriveWorkspaceZoneSituationFromThreads(ws.connected, threadSituations);
      const isKeyboardCommandTargetZone =
        mapKeyboardCue &&
        cmdTid != null &&
        cmdTarget != null &&
        cmdTarget.workspace_id === ws.id;
      workspaceMapIslands.push({
        zoneIndex: wi,
        data: {
          workspaceId: ws.id,
          name: ws.name,
          path: ws.path,
          branchLabel:
            activeWorkspaceId === ws.id ? (mapContextBranch?.trim() ? mapContextBranch.trim() : null) : null,
          connected: ws.connected,
          isActiveWorkspace: activeWorkspaceId === ws.id,
          threadCount: threads.length,
          pendingCount,
          runningCount,
          errorCount,
          anyProcessing,
          situation: zoneSituation,
          isKeyboardCommandTargetZone,
          islandSeed: ws.settings.commandMap?.islandSeed ?? hashStringToUint32(`island|${ws.id}`),
        },
      });
    }
    return { workspaceMapIslands, agentUnitNodesBuilt, mapZoneNodesBuilt, agentUnitDataByFlowId };
    // `itemsSurfaceKey` stands in for `itemsByThread` so streaming deltas that don't change what the map shows
    // don't rebuild every island and agent node.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    workspacesSorted,
    threadsByWorkspace,
    itemsSurfaceKey,
    threadStatusById,
    planByThread,
    tokenUsageByThread,
    approvals,
    modelBadge,
    activeWorkspaceId,
    activeThreadId,
    mapContextBranch,
    commandTargetApproval,
    mapNowMs,
  ]);

  const waypointNodesBuilt = useMemo((): MapWaypointNodeType[] => {
    const out: MapWaypointNodeType[] = [];
    for (let wi = 0; wi < workspacesSorted.length; wi++) {
      const ws = workspacesSorted[wi];
      const origin = zoneOriginForIndex(wi);
      for (const wp of ws.settings.commandMap?.waypoints ?? []) {
        out.push({
          id: makeWaypointFlowId(ws.id, wp.id),
          type: "mapWaypoint",
          position: { x: origin.x + wp.x, y: origin.y + wp.y },
          /* Pin + label; keeps hit target and minimap in sync with CSS. */
          width: AGENT_UNIT_NODE_WIDTH,
          height: AGENT_UNIT_NODE_HEIGHT,
          style: { width: AGENT_UNIT_NODE_WIDTH, height: AGENT_UNIT_NODE_HEIGHT },
          data: {
            waypointId: wp.id,
            workspaceId: ws.id,
            label: wp.label,
            color: wp.color,
          },
          selected: false,
          draggable: true,
          selectable: false,
          zIndex: 2,
        });
      }
    }
    return out;
  }, [workspacesSorted]);

  const flowNodesMerged = useMemo(
    (): CommandCenterFlowNode[] => [
      ...mapZoneNodesBuilt,
      ...agentUnitNodesBuilt,
      ...waypointNodesBuilt,
    ],
    [mapZoneNodesBuilt, agentUnitNodesBuilt, waypointNodesBuilt],
  );

  useLayoutEffect(() => {
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n] as const));
      return flowNodesMerged.map((n) => {
        if (n.type !== "agentUnit") {
          /* App owns focus via `activeThreadId`; never leave RF graph-selection set on waypoints / zones. */
          return { ...n, selected: false };
        }
        const file = n.position;
        const last = lastAgentFilePosRef.current.get(n.id);
        if (last && last.x === file.x && last.y === file.y) {
          const p = prevById.get(n.id);
          if (p && p.type === "agentUnit") {
            // Keep in-flow position (drag / RF) while file-backed position is unchanged; agent
            // highlight is from `selectedId` in MapAgentFiguresLayer, not `node.selected`.
            return { ...n, position: p.position, selected: false };
          }
        }
        lastAgentFilePosRef.current.set(n.id, { x: file.x, y: file.y });
        return { ...n, selected: false };
      });
    });
    /* Clears `nodesSelectionActive` in the @xyflow store (NodesSelection = dotted grab rect). */
    flowStore.getState().unselectNodesAndEdges();
  }, [flowNodesMerged, setNodes, flowStore]);

  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (persistTimer.current) {
        clearTimeout(persistTimer.current);
      }
    };
  }, []);
  const schedulePersistFromFlow = useCallback(() => {
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
    }
    persistTimer.current = setTimeout(() => {
      const flowNodes = getNodes();
      const vp = getViewport();
      try {
        localStorage.setItem(
          GLOBAL_VP_KEY,
          JSON.stringify({ x: vp.x, y: vp.y, zoom: vp.zoom }),
        );
      } catch {
        /* ignore */
      }
      const sorted = workspacesSortedRef.current;
      const idxMap = new Map<string, number>();
      sorted.forEach((w, i) => idxMap.set(w.id, i));

      const byWorkspace: Record<string, Record<string, CommandMapNodePosition>> = {};
      const waypointByWorkspace: Record<string, CommandMapWaypoint[]> = {};

      for (const n of flowNodes) {
        if (n.type === "mapWaypoint") {
          const parsedWp = parseWaypointFlowId(n.id);
          if (!parsedWp) {
            continue;
          }
          const wi = idxMap.get(parsedWp.workspaceId) ?? 0;
          const origin = zoneOriginForIndex(wi);
          const d = n.data as MapWaypointNodeData;
          waypointByWorkspace[parsedWp.workspaceId] ??= [];
          waypointByWorkspace[parsedWp.workspaceId].push({
            id: parsedWp.waypointId,
            x: n.position.x - origin.x,
            y: n.position.y - origin.y,
            label: d.label,
            color: d.color,
          });
          continue;
        }
        const p = parseFlowNodeId(n.id);
        if (!p) {
          continue;
        }
        const wi = idxMap.get(p.workspaceId) ?? 0;
        const origin = zoneOriginForIndex(wi);
        const wEntry = sorted.find((w) => w.id === p.workspaceId);
        if (!wEntry) {
          continue;
        }
        byWorkspace[p.workspaceId] ??= { ...(wEntry.settings.commandMap?.nodePositions ?? {}) };
        const islandSeedPersist =
          wEntry.settings.commandMap?.islandSeed ?? hashStringToUint32(`island|${p.workspaceId}`);
        const mapDecorSeedPersist = hashStringToUint32(`workspace-decor|${p.workspaceId}`);
        const { width: deckW, height: deckH } = workspaceDeckDimensions();
        const landPersist = buildIslandLandFromSeed(islandSeedPersist, deckW, deckH);
        const rawLocal = { x: n.position.x - origin.x, y: n.position.y - origin.y };
        const snappedCell = snapAgentUnitLocalToLandCell(
          rawLocal,
          landPersist,
          islandSeedPersist,
          mapDecorSeedPersist,
        );
        const snappedLocal = agentUnitLocalTopLeftForLandCell(snappedCell.tx, snappedCell.ty);
        byWorkspace[p.workspaceId][p.threadId] = {
          ...wEntry.settings.commandMap?.nodePositions?.[p.threadId],
          x: snappedLocal.x,
          y: snappedLocal.y,
        };
      }

      const activeWs = activeWorkspaceIdRef.current;
      const wids = new Set<string>([
        ...Object.keys(byWorkspace),
        ...Object.keys(waypointByWorkspace),
      ]);
      if (activeWs) {
        wids.add(activeWs);
      }

      for (const wid of wids) {
        const wEntry = sorted.find((w) => w.id === wid);
        if (!wEntry) {
          continue;
        }
        const nodePositions =
          byWorkspace[wid] ?? wEntry.settings.commandMap?.nodePositions ?? {};
        const waypoints =
          waypointByWorkspace[wid] ?? wEntry.settings.commandMap?.waypoints ?? [];
        const viewport =
          wid === activeWs
            ? { x: vp.x, y: vp.y, zoom: vp.zoom }
            : wEntry.settings.commandMap?.viewport;
        onUpdateWorkspaceSettings(wid, {
          ...wEntry.settings,
          commandMap: {
            ...wEntry.settings.commandMap,
            nodePositions,
            viewport,
            waypoints,
          },
        });
      }
    }, 450);
  }, [getNodes, getViewport, onUpdateWorkspaceSettings]);

  const onNodeDragStart = useCallback(() => {
    isNodeDragActiveRef.current = true;
  }, []);

  const onNodeDragStop = useCallback(() => {
    isNodeDragActiveRef.current = false;
    flowStore.getState().unselectNodesAndEdges();
    setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
    schedulePersistFromFlow();
  }, [flowStore, schedulePersistFromFlow, setNodes]);

  const onMoveEnd = useCallback(() => {
    const v = getViewport();
    const s = snapViewportTranslation(v.x, v.y);
    if (Math.abs(s.x - v.x) > 1e-4 || Math.abs(s.y - v.y) > 1e-4) {
      void setViewport({ x: s.x, y: s.y, zoom: v.zoom }, { duration: 0 });
    }
    schedulePersistFromFlow();
  }, [getViewport, setViewport, schedulePersistFromFlow]);

  const onNodeClick = useCallback(
    (_: unknown, node: Node) => {
      const parsed = parseFlowNodeId(node.id);
      if (!parsed) {
        return;
      }
      onSelectThread(parsed.workspaceId, parsed.threadId);
    },
    [onSelectThread],
  );

  const resetLayout = useCallback(() => {
    const { width: deckW, height: deckH } = workspaceDeckDimensions();
    for (const ws of workspacesSortedRef.current) {
      const threads = threadsByWorkspace[ws.id] ?? [];
      const orderedThreadPairs: ThreadOrderEntry[] = threads.map((t) => ({
        workspaceId: ws.id,
        threadId: t.id,
      }));
      const laid = layoutNewThreadPositions(orderedThreadPairs, {});
      const base = mergeCommandPositions({}, laid);
      const islandSeedReset =
        ws.settings.commandMap?.islandSeed ?? hashStringToUint32(`island|${ws.id}`);
      const mapDecorSeedReset = hashStringToUint32(`workspace-decor|${ws.id}`);
      const landReset = buildIslandLandFromSeed(islandSeedReset, deckW, deckH);
      const merged: Record<string, CommandMapNodePosition> = {};
      for (const [tid, pos] of Object.entries(base)) {
        const cell = snapAgentUnitLocalToLandCell(
          { x: pos.x, y: pos.y },
          landReset,
          islandSeedReset,
          mapDecorSeedReset,
        );
        const loc = agentUnitLocalTopLeftForLandCell(cell.tx, cell.ty);
        merged[tid] = { x: loc.x, y: loc.y };
      }
      onUpdateWorkspaceSettings(ws.id, {
        ...ws.settings,
        commandMap: {
          ...ws.settings.commandMap,
          nodePositions: merged,
        },
      });
    }
    requestAnimationFrame(() => {
      void fitAllWorkspacesInView({ duration: 400 });
    });
  }, [threadsByWorkspace, onUpdateWorkspaceSettings, fitAllWorkspacesInView]);

  const handleNodesChange = useCallback<OnNodesChange<CommandCenterFlowNode>>(
    (changes) => {
      setNodes((nds) => {
        const next = applyNodeChanges(changes, nds);
        /* This canvas does not use React Flow graph selection — only `activeThreadId` + MapAgentFiguresLayer.
         * Any `node.selected` enables NodesSelection (yellow dotted grab rect) + group-drag; strip always. */
        return next.map((n) => ({ ...n, selected: false }));
      });
      flowStore.getState().unselectNodesAndEdges();
    },
    [setNodes, flowStore],
  );

  const selectionData = useMemo((): AgentUnitNodeData | null => {
    if (!selectedId) {
      return null;
    }
    const n = nodes.find((x) => x.id === selectedId);
    if (n?.type === "agentUnit") {
      return n.data as AgentUnitNodeData;
    }
    /* Map node omitted when persisted agent is hidden (2h idle); Command bar still needs backing data. */
    return agentUnitDataByFlowId[selectedId] ?? null;
  }, [nodes, selectedId, agentUnitDataByFlowId]);

  const selectionApproval = useMemo(() => {
    if (!activeWorkspaceId || !activeThreadId) {
      return null;
    }
    return approvalForThread(approvals, activeWorkspaceId, activeThreadId);
  }, [approvals, activeWorkspaceId, activeThreadId]);

  const selectionIsCommandTarget = useMemo(() => {
    if (!commandTargetApproval || !activeWorkspaceId || !activeThreadId) {
      return false;
    }
    const tid = approvalThreadId(commandTargetApproval);
    return (
      commandTargetApproval.workspace_id === activeWorkspaceId && tid === activeThreadId
    );
  }, [commandTargetApproval, activeWorkspaceId, activeThreadId]);

  const onJumpToCommandTarget = useCallback(() => {
    const r = commandTargetApproval;
    if (!r) {
      return;
    }
    const tid = approvalThreadId(r);
    if (!tid) {
      return;
    }
    onSelectThread(r.workspace_id, tid);
    const id = makeFlowNodeId(r.workspace_id, tid);
    const wspId = r.workspace_id;
    scheduleLayoutFrame(() => {
      void (async () => {
        const ok = await runFit({ nodes: [{ id }], ...mapFitFrameOpts });
        if (!ok) {
          const wi = workspacesSortedRef.current.findIndex((w) => w.id === wspId);
          if (wi >= 0) {
            setViewportToIsland(
              wi,
              MAP_FIT.workspaceIsland.padding,
              prefersReducedMotion ? 0 : MAP_FIT.workspaceIsland.duration,
            );
          }
        }
      })();
    });
  }, [
    commandTargetApproval,
    onSelectThread,
    runFit,
    mapFitFrameOpts,
    setViewportToIsland,
    prefersReducedMotion,
  ]);

  const commandBarVisible = useMemo(() => {
    const showInlineApproval =
      selectionData != null &&
      selectionApproval != null &&
      selectionIsCommandTarget;
    const showNormalRow = selectionData != null && !showInlineApproval;
    return showNormalRow || showInlineApproval;
  }, [selectionIsCommandTarget, selectionData, selectionApproval]);

  const triageRows = useMemo(
    () =>
      buildGlobalCommandCenterTriageRows(
        workspacesSorted,
        threadsByWorkspace,
        itemsByThread,
        threadStatusById,
        approvals,
      ),
    // `itemsSurfaceKey` stands in for `itemsByThread`: it only changes when the preview text shown here changes,
    // so streaming deltas don't rebuild every triage row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspacesSorted, threadsByWorkspace, itemsSurfaceKey, threadStatusById, approvals],
  );

  const onEventLogSelectEntry = useCallback(
    (workspaceId: string, threadId: string) => {
      const id = makeFlowNodeId(workspaceId, threadId);
      onSelectThread(workspaceId, threadId);
      scheduleLayoutFrame(() => {
        void (async () => {
          const ok = await runFit({ nodes: [{ id }], ...mapFitFrameOpts });
          if (!ok) {
            const wi = workspacesSorted.findIndex((w) => w.id === workspaceId);
            if (wi >= 0) {
              setViewportToIsland(
                wi,
                MAP_FIT.workspaceIsland.padding,
                prefersReducedMotion ? 0 : MAP_FIT.workspaceIsland.duration,
              );
            }
          }
        })();
      });
    },
    [
      onSelectThread,
      runFit,
      mapFitFrameOpts,
      workspacesSorted,
      setViewportToIsland,
      prefersReducedMotion,
    ],
  );

  const threadUnitCount = useMemo(() => {
    let n = 0;
    for (const w of workspacesSorted) {
      n += (threadsByWorkspace[w.id] ?? []).length;
    }
    return n;
  }, [workspacesSorted, threadsByWorkspace]);
  const activeWorkspaceThreadListLoading = Boolean(
    activeWorkspaceId && threadListLoadingByWorkspace[activeWorkspaceId],
  );
  const activeTurnDiffPreview = useMemo(() => {
    if (!activeThreadId) {
      return null;
    }
    const raw = turnDiffByThread[activeThreadId];
    return raw?.trim() ? raw : null;
  }, [activeThreadId, turnDiffByThread]);
  /**
   * App already has a workspace+thread; map row data may still be missing (e.g. node not in flow yet,
   * persisted agent hidden). Do not show “Pick an agent” in that case — that copy is for no selection.
   */
  const hasActiveMapAgent = Boolean(activeWorkspaceId && activeThreadId);
  /** Shown when the map is usable but nothing is selected. */
  const showIslandIdleStrip =
    !commandBarVisible && workspacesSorted.length > 0 && !activeWorkspaceThreadListLoading;
  /* Keep the same deck chrome as idle/command; excluding loading caused a visible bar resize. */
  const islandStackVisible =
    commandBarVisible ||
    showIslandIdleStrip ||
    activeWorkspaceThreadListLoading ||
    hasActiveMapAgent;

  const jumpHandler = useCallback(
    (index: number) => {
      const w = workspacesSorted[index];
      const hopMs = prefersReducedMotion ? 0 : MAP_FIT.workspaceCycle.duration;
      /* Set skip / generation before `onJumpWorkspace` so the camera effect cannot start `runFit`
       * in the same commit (e.g. null → first workspace) before these refs update. */
      if (w) {
        cameraFitGenerationRef.current += 1;
        mapWorkspaceCycleSkipCameraSyncRef.current = true;
        mapCameraHopSuppressResizeRefitUntilRef.current = performance.now() + hopMs + 450;
      }
      onJumpWorkspace?.(index);
      if (!w) {
        return;
      }
      // Always frame the Kenney island rect, not the agent-unit bounds — thread clusters sit
      // off-center on the playfield, which made Mod+ workspace hops / Mod+1–9 feel “wrong” on larger grids.
      scheduleLayoutFrame(() => {
        setViewportToIsland(index, MAP_FIT.workspaceCycle.padding, hopMs);
        /* If `activeWorkspaceId` did not change (e.g. single workspace), the camera effect never
         * runs — clear skip so a later navigation is not mistaken for a workspace camera hop / Mod+1–9. */
        mapWorkspaceCycleSkipCameraSyncRef.current = false;
      });
    },
    [onJumpWorkspace, workspacesSorted, prefersReducedMotion, setViewportToIsland],
  );

  const cycleWorkspace = useCallback(() => {
    dismissMapChromeMenus();
    if (workspacesSorted.length === 0) {
      return;
    }
    const idx = activeWorkspaceId
      ? workspacesSorted.findIndex((w) => w.id === activeWorkspaceId)
      : -1;
    const next = (idx + 1) % workspacesSorted.length;
    jumpHandler(next);
  }, [activeWorkspaceId, dismissMapChromeMenus, jumpHandler, workspacesSorted]);

  const previousWorkspace = useCallback(() => {
    dismissMapChromeMenus();
    const n = workspacesSorted.length;
    if (n === 0) {
      return;
    }
    const idx = activeWorkspaceId
      ? workspacesSorted.findIndex((w) => w.id === activeWorkspaceId)
      : -1;
    const prev = idx < 0 ? n - 1 : (idx - 1 + n) % n;
    jumpHandler(prev);
  }, [activeWorkspaceId, dismissMapChromeMenus, jumpHandler, workspacesSorted]);

  const workspaceForMapMenu = useMemo((): WorkspaceInfo | null => {
    if (!workspaceMapMenu) {
      return null;
    }
    return workspacesSorted.find((w) => w.id === workspaceMapMenu.workspaceId) ?? null;
  }, [workspaceMapMenu, workspacesSorted]);

  const workspaceMenuRecentThreads = useMemo((): ThreadSummary[] => {
    if (!workspaceMapMenu) {
      return [];
    }
    const list = threadsByWorkspace[workspaceMapMenu.workspaceId] ?? [];
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
  }, [workspaceMapMenu, threadsByWorkspace]);

  const workspacesForPaneMenu = useMemo(
    () => workspacesSorted.map((w) => ({ id: w.id, name: w.name })),
    [workspacesSorted],
  );

  const threadMenuWorkspace = useMemo((): WorkspaceInfo | null => {
    if (!threadMapMenu) {
      return null;
    }
    return workspacesSorted.find((w) => w.id === threadMapMenu.workspaceId) ?? null;
  }, [threadMapMenu, workspacesSorted]);

  const threadMenuName = useMemo(() => {
    if (!threadMapMenu) {
      return "";
    }
    const list = threadsByWorkspace[threadMapMenu.workspaceId] ?? [];
    return list.find((t) => t.id === threadMapMenu.threadId)?.name ?? "Agent";
  }, [threadMapMenu, threadsByWorkspace]);

  const frameWorkspaceZoneCore = useCallback(
    (workspaceId: string) => {
      const wi = workspacesSorted.findIndex((w) => w.id === workspaceId);
      if (wi < 0) {
        return;
      }
      const d = prefersReducedMotion ? 0 : MAP_FIT.workspaceIsland.duration;
      setViewportToIsland(wi, MAP_FIT.workspaceIsland.padding, d);
    },
    [workspacesSorted, prefersReducedMotion, setViewportToIsland],
  );

  const frameWorkspaceZone = useCallback(
    (workspaceId: string) => {
      scheduleLayoutFrame(() => {
        void frameWorkspaceZoneCore(workspaceId);
      });
    },
    [frameWorkspaceZoneCore],
  );

  const onMinimapNodeClick = useCallback(
    (event: ReactMouseEvent<Element>, node: Node) => {
      if (node.type !== "mapZoneMinimap") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      dismissMapChromeMenus();
      const workspaceId = (node.data as MapZoneMinimapNodeData).workspaceId;
      const wi = workspacesSorted.findIndex((w) => w.id === workspaceId);
      if (wi < 0) {
        return;
      }
      cameraFitGenerationRef.current += 1;
      mapWorkspaceCycleSkipCameraSyncRef.current = true;
      const d = prefersReducedMotion ? 0 : MAP_FIT.workspaceIsland.duration;
      mapCameraHopSuppressResizeRefitUntilRef.current = performance.now() + d + 450;
      onFocusWorkspace?.(workspaceId);
      scheduleLayoutFrame(() => {
        setViewportToIsland(wi, MAP_FIT.workspaceIsland.padding, d);
        mapWorkspaceCycleSkipCameraSyncRef.current = false;
      });
    },
    [
      dismissMapChromeMenus,
      workspacesSorted,
      onFocusWorkspace,
      prefersReducedMotion,
      setViewportToIsland,
    ],
  );

  const onMapPaneContextMenu = useCallback(
    (e: ReactMouseEvent<Element> | globalThis.MouseEvent) => {
      if (isPanModifierDown) {
        return;
      }
      e.preventDefault();
      setWaypointContextMenu(null);
      setThreadMapMenu(null);
      const p = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const hitIsland = zoneIndexByIslandFrameHit(p, workspacesSorted.length);
      if (hitIsland != null) {
        const ws = workspacesSorted[hitIsland];
        if (ws) {
          setPaneMenu(null);
          setWorkspaceMapMenu({ x: e.clientX, y: e.clientY, workspaceId: ws.id });
          return;
        }
      }
      const idx = workspaceZoneIndexForFlowPoint(p, workspacesSorted.length);
      if (idx != null) {
        const ws = workspacesSorted[idx];
        if (ws) {
          setPaneMenu(null);
          setWorkspaceMapMenu({ x: e.clientX, y: e.clientY, workspaceId: ws.id });
          return;
        }
      }
      setWorkspaceMapMenu(null);
      setPaneMenu({ x: e.clientX, y: e.clientY });
    },
    [screenToFlowPosition, workspacesSorted, isPanModifierDown],
  );

  const onPaneMapClick = useCallback(
    (_e: ReactMouseEvent) => {
      dismissMapChromeMenus();
      onClearThreadSelection?.();
    },
    [dismissMapChromeMenus, onClearThreadSelection],
  );

  const onMapNodeDoubleClick = useCallback((e: ReactMouseEvent) => {
    e.preventDefault();
  }, []);

  /** Frame the map on the active agent or workspace (command bar **Focus**, palette navigation, etc.). */

  const frameMapScope = useCallback(() => {
    dismissMapChromeMenus();
    /* Instant camera: eased fitView/setViewport at medium–large pane sizes leaves a 1px horizontal
     * compositor seam above the pirate sea canvas vs the RF viewport (workspace hops were fixed similarly). */
    const focusSnapMs = 0;
    scheduleLayoutFrame(() => {
      if (activeWorkspaceId && activeThreadId) {
        const wId = activeWorkspaceId;
        const id = makeFlowNodeId(wId, activeThreadId);
        void (async () => {
          const ok = await runFit({
            nodes: [{ id }],
            ...mapFitFrameOpts,
            duration: focusSnapMs,
          });
          if (!ok) {
            const wi = workspacesSorted.findIndex((e) => e.id === wId);
            if (wi >= 0) {
              setViewportToIsland(wi, MAP_FIT.workspaceIsland.padding, focusSnapMs);
            }
          }
        })();
        return;
      }
      if (activeWorkspaceId) {
        const wi = workspacesSorted.findIndex((w) => w.id === activeWorkspaceId);
        if (wi >= 0) {
          setViewportToIsland(wi, MAP_FIT.workspaceIsland.padding, focusSnapMs);
        }
        return;
      }
      void fitAllWorkspacesInView({ duration: focusSnapMs });
    });
  }, [
    activeWorkspaceId,
    activeThreadId,
    dismissMapChromeMenus,
    runFit,
    mapFitFrameOpts,
    fitAllWorkspacesInView,
    workspacesSorted,
    setViewportToIsland,
  ]);

  const onGoToWorkspaceFromPalette = useCallback(
    (workspaceId: string) => {
      const idx = workspacesSorted.findIndex((w) => w.id === workspaceId);
      if (idx >= 0) {
        jumpHandler(idx);
      }
    },
    [workspacesSorted, jumpHandler],
  );

  useCommandCenterHotkeys({
    enabled: true,
    isCommandPaletteOpen: () => commandPaletteOpen,
    onToggleCommandPalette: () => setCommandPaletteOpen((o) => !o),
    onEscapePriority: () => {
      if (commandPaletteOpen) {
        setCommandPaletteOpen(false);
        return true;
      }
      if (waypointContextMenu) {
        setWaypointContextMenu(null);
        return true;
      }
      if (threadMapMenu) {
        setThreadMapMenu(null);
        return true;
      }
      if (workspaceMapMenu) {
        setWorkspaceMapMenu(null);
        return true;
      }
      if (paneMenu) {
        setPaneMenu(null);
        return true;
      }
      return onEscapePriority?.() ?? false;
    },
    onToggleMap: onToggleInspector,
    onFitView: () => {
      dismissMapChromeMenus();
      void fitAllWorkspacesInView();
    },
    onZoomIn: () => {
      dismissMapChromeMenus();
      zoomIn();
    },
    onZoomOut: () => {
      dismissMapChromeMenus();
      zoomOut();
    },
    onResetLayout: () => {
      dismissMapChromeMenus();
      resetLayout();
    },
    onClearSelection: () => {
      dismissMapChromeMenus();
      onClearThreadSelection?.();
    },
    onOpenChat: onOpenInspectorChat,
    onOpenDiff: onToggleMapGitDiff ?? onOpenInspectorDiff,
    onCycleTreePanelTabs:
      treePanelOpen && onGitPanelModeChange ? cycleGitTreeMode : undefined,
    onCycleWorkspace: () => {
      void cycleWorkspace();
    },
    onPreviousWorkspace: () => {
      void previousWorkspace();
    },
    onNextWorkspace: () => {
      void cycleWorkspace();
    },
    onCloseActiveWorkspace:
      activeWorkspaceId && onRemoveWorkspace
        ? () => {
            dismissMapChromeMenus();
            void onRemoveWorkspace(activeWorkspaceId);
          }
        : undefined,
    onNewThreadInActive: () => {
      dismissMapChromeMenus();
      if (selectionData != null) {
        onOpenInspectorChat();
        return;
      }
      void onNewThreadInActiveWorkspace?.();
    },
    onToggleThreadList: onToggleThreadList,
    onCycleThreadTriageFilter: logCollapsed ? undefined : cycleTriageFilter,
    onApprove: () => {
      const r = commandTargetApproval;
      if (r) {
        void onApprovalDecision(r, "accept");
      }
    },
    onReject: () => {
      const r = commandTargetApproval;
      if (r) {
        void onApprovalDecision(r, "decline");
      }
    },
    onJumpToCommandTarget:
      commandTargetApproval != null && !selectionIsCommandTarget
        ? onJumpToCommandTarget
        : undefined,
    onJumpWorkspace: jumpHandler,
  });

  const minimapNodeColor = useCallback(
    (n: Node) => {
      if (n.type === "mapZoneMinimap") {
        return minimapZoneFootprintColor(colorMode);
      }
      if (n.type === "mapWaypoint") {
        const d = n.data as MapWaypointNodeData;
        return d.color;
      }
      const d = n.data as AgentUnitNodeData | undefined;
      if (!d) {
        return minimapColorForSituation("idle", colorMode);
      }
      return minimapColorForSituation(deriveUnitSituation(d), colorMode);
    },
    [colorMode],
  );

  const minimapMaskColor =
    colorMode === "dark" ? "rgba(22, 20, 32, 0.78)" : "rgba(248, 246, 238, 0.62)";

  const minimapClassName = useCallback((n: Node) => {
    if (n.type === "mapZoneMinimap") {
      return "cc-minimap-node cc-minimap-node--deck";
    }
    if (n.type === "mapWaypoint") {
      return "cc-minimap-node cc-minimap-node--waypoint";
    }
    const d = n.data as AgentUnitNodeData | undefined;
    const unitBase = "cc-minimap-node cc-minimap-node--unit";
    if (!d) {
      return unitBase;
    }
    const mod = minimapClassNameForSituation(deriveUnitSituation(d));
    return mod ? `${unitBase} ${mod}` : unitBase;
  }, []);

  const themeControlNext = cycleThemePreference(themePreference);
  const themeControlTitle = `${themePreferenceLabel(themePreference)} — click for ${themePreferenceLabel(themeControlNext)}`;
  const themeControlAriaLabel = `Appearance: ${themePreferenceLabel(themePreference)}. Activate to use ${themePreferenceLabel(themeControlNext)}.`;

  const isMac = isMacPlatform();
  const changesDeckHint = isMac
    ? "Changes (⌘D) — ⌥⌘D cycles Diff / Commits"
    : "Changes (Ctrl+D) — Alt+Ctrl+D cycles Diff / Commits";

  return (
    <div
      ref={deckRef}
      className="cc-deck"
      data-testid="cc-command-center"
      data-cc-log={logCollapsed ? "collapsed" : "open"}
      data-cc-tree={treePanelOpen && gitTreeBody != null ? "open" : "collapsed"}
      data-cc-thread-dock={threadDockExpanded ? "open" : "closed"}
      data-cc-command-bar={islandStackVisible ? "visible" : "hidden"}
    >
      <div className="cc-deck-split" style={deckSplitStyle}>
        {gitTreeBody != null && onToggleMapGitDiff && onGitPanelModeChange ? (
          <>
            <TreePanel
              open={treePanelOpen}
              onToggle={onToggleMapGitDiff}
              mode={gitPanelMode}
              onModeChange={onGitPanelModeChange}
              diffChangedFileCount={gitDiffChangedFileCount}
            >
              {gitTreeBody}
            </TreePanel>
            {treePanelOpen ? (
              <div
                className="cc-tree-panel-resizer"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize Changes panel"
                onPointerDown={onTreePanelResizePointerDown}
                onPointerMove={onTreePanelResizePointerMove}
                onPointerUp={onTreePanelResizePointerUp}
                onPointerCancel={onTreePanelResizePointerUp}
                onLostPointerCapture={onTreePanelResizeLostPointerCapture}
              />
            ) : null}
          </>
        ) : null}
        <div className="cc-deck-main">
          <div className="cc-map-stage" data-cc-map-sea="pirates">
            <div
              className="cc-deck-island"
              data-cc-onboarding="deck-island"
              data-tauri-drag-region
              role="region"
              aria-label="Map activity and actions"
            >
              <div
                className={
                  "cc-deck-island__strip" +
                  (commandBarVisible ? " cc-deck-island__strip--with-command" : "")
                }
              >
                <div className="cc-deck-island__lane">
                  <div className="cc-deck-island__activity" data-cc-onboarding="island-activity">
                    {activeWorkspaceThreadListLoading ? (
                      <div
                        className="cc-island-idle cc-island-idle--loading"
                        data-tauri-drag-region="false"
                        aria-busy="true"
                      >
                        <CaretDotLoader
                          size="sm"
                          className="cc-island-idle-loader"
                          label="Loading"
                          accessibleName="Loading thread list for this workspace"
                        />
                      </div>
                    ) : null}
                    {showIslandIdleStrip && threadUnitCount > 0 && !hasActiveMapAgent ? (
                      <div
                        className="cc-island-idle"
                        data-tauri-drag-region="false"
                        role="status"
                        aria-live="polite"
                        aria-label="Pick an agent on the map"
                      >
                        <span className="cc-island-idle__text">Pick an agent</span>
                      </div>
                    ) : null}
                  </div>
                  <div className="cc-deck-island__actions">
                    <div
                      className="cc-deck-island__action-strip"
                      role="toolbar"
                      aria-label="Changes, Agent, Triage"
                      data-cc-onboarding="island-inspectors"
                    >
                      {onToggleMapGitDiff || onOpenInspectorDiff ? (
                        <button
                          type="button"
                          className={mapGitDiffOpen ? "is-active" : undefined}
                          onClick={onToggleMapGitDiff ?? onOpenInspectorDiff}
                          aria-pressed={mapGitDiffOpen}
                          title={changesDeckHint}
                          data-cc-onboarding="tree-toolbar"
                          data-tauri-drag-region="false"
                        >
                          Changes
                          <kbd className="cc-kbd">
                            {isMac ? "⌘D" : "Ctrl+D"}
                          </kbd>
                        </button>
                      ) : null}
                      {onToggleInspector ? (
                        <button
                          type="button"
                          className={threadDockExpanded ? "is-active" : undefined}
                          onClick={onToggleInspector}
                          aria-pressed={threadDockExpanded}
                          aria-label={
                            threadDockExpanded
                              ? isMac
                                ? "Hide thread & composer (⌘G)"
                                : "Hide thread & composer (Ctrl+G)"
                              : isMac
                                ? "Show thread & composer (⌘G)"
                                : "Show thread & composer (Ctrl+G)"
                          }
                          title={
                            isMac
                              ? "Agent (⌘G) — chat & composer"
                              : "Agent (Ctrl+G) — chat & composer"
                          }
                          data-cc-onboarding="main-dock-toggle"
                          data-tauri-drag-region="false"
                        >
                          Agent
                          <kbd className="cc-kbd">
                            {isMac ? "⌘G" : "Ctrl+G"}
                          </kbd>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={!logCollapsed ? "is-active" : undefined}
                        onClick={onToggleThreadList}
                        aria-pressed={!logCollapsed}
                        aria-label={
                          logCollapsed
                            ? isMac
                              ? "Open triage (⌘L)"
                              : "Open triage (Ctrl+L)"
                            : isMac
                              ? "Hide triage (⌘L)"
                              : "Hide triage (Ctrl+L)"
                        }
                        title={
                          isMac
                            ? "Triage (⌘L) — all agents on the map; ⌥⌘L cycles tabs"
                            : "Triage (Ctrl+L) — all agents on the map; Alt+Ctrl+L cycles tabs"
                        }
                        data-cc-onboarding="event-log-toolbar"
                        data-tauri-drag-region="false"
                      >
                        Triage
                        <kbd className="cc-kbd">
                          {isMac ? "⌘L" : "Ctrl+L"}
                        </kbd>
                      </button>
                    </div>
                  </div>
                </div>
                {commandBarVisible ? (
                  <CommandBar
                    selection={selectionData}
                    selectionApproval={selectionApproval}
                    selectionIsCommandTarget={selectionIsCommandTarget}
                    turnDiffPreview={activeTurnDiffPreview}
                    mapReadoutOnly={threadDockExpanded}
                    onApprove={() =>
                      commandTargetApproval &&
                      void onApprovalDecision(commandTargetApproval, "accept")
                    }
                    onReject={() =>
                      commandTargetApproval &&
                      void onApprovalDecision(commandTargetApproval, "decline")
                    }
                    onFocusMap={frameMapScope}
                    onFocusComposer={onOpenInspectorChat}
                  />
                ) : null}
              </div>
            </div>
            {workspacesSorted.length === 0 ? (
              <div className="cc-map-empty-hint" role="status" aria-live="polite">
                <div className="cc-map-empty-hint__card">
                  <p className="cc-map-empty-hint__title">
                    {workspaceLoadError ? "Could not load workspaces" : "Add a workspace"}
                  </p>
                  <p className="cc-map-empty-hint__body">
                    {workspaceLoadError ??
                      "A workspace is a project folder. After it is on the map, send an agent the first message."}
                  </p>
                  {onAddWorkspace ? (
                    <div className="cc-map-onboarding-actions">
                      <button
                        type="button"
                        className="cc-map-onboarding-primary"
                        onClick={onAddWorkspace}
                      >
                        Add workspace
                      </button>
                    </div>
                  ) : null}
                  <p className="cc-map-empty-hint__note">
                    You can also right-click the sea, or press{" "}
                    <kbd className="cc-kbd">{isMac ? "⌘K" : "Ctrl+K"}</kbd>.
                  </p>
                  {typeof window !== "undefined" && "__TAURI_INTERNALS__" in window ? null : (
                    <p className="cc-map-empty-hint__note">
                      This browser tab cannot open a folder. Use the Caret app.
                    </p>
                  )}
                </div>
              </div>
            ) : workspaceLoadError ? (
              <div className="cc-map-empty-hint" role="alert">
                <div className="cc-map-empty-hint__card">
                  <p className="cc-map-empty-hint__title">Could not refresh workspaces</p>
                  <p className="cc-map-empty-hint__body">{workspaceLoadError}</p>
                </div>
              </div>
            ) : null}
            <div
              ref={flowWrapRef}
              className="cc-flow-wrap"
              data-cc-onboarding="map-stage"
              data-cc-map-sea="pirates"
            >
              <ReactFlow
                nodes={nodes}
                edges={[]}
                nodeTypes={nodeTypes}
                onNodesChange={handleNodesChange}
                onNodeClick={onNodeClick}
                onNodeDoubleClick={onMapNodeDoubleClick}
                onNodeDragStart={onNodeDragStart}
                onNodeDragStop={onNodeDragStop}
                onNodeContextMenu={onNodeContextMenu}
                onMoveEnd={onMoveEnd}
                onMoveStart={dismissMapChromeMenus}
                onPaneClick={onPaneMapClick}
                onPaneContextMenu={onMapPaneContextMenu}
                elementsSelectable={false}
                elevateNodesOnSelect={false}
                selectNodesOnDrag={false}
                selectionOnDrag={false}
                fitView
                fitViewOptions={{
                  padding: mapReactiveFitPadding,
                  minZoom: mapMinZoom,
                  maxZoom: MAP_VIEW_MAX_ZOOM,
                }}
                translateExtent={mapTranslateExtent}
                minZoom={mapMinZoom}
                maxZoom={MAP_VIEW_MAX_ZOOM}
                panOnDrag={isPanModifierDown}
                panOnScroll={false}
                zoomOnScroll
                zoomOnDoubleClick={false}
                colorMode={colorMode}
                proOptions={{ hideAttribution: true }}
              >
                <PirateMapWorldShell>
                  <PirateSeaLayer />
                  {workspaceMapIslands.length > 0 ? (
                    <WorkspaceIslandsMapLayer islands={workspaceMapIslands} />
                  ) : null}
                  <MapAgentFiguresLayer
                    nodes={nodes}
                    activeAgentFlowNodeId={selectedId}
                  />
                </PirateMapWorldShell>
                <Controls
                  showZoom={false}
                  showFitView={false}
                  showInteractive={false}
                  className="cc-map-flow-controls"
                >
                  <ControlButton
                    type="button"
                    className="react-flow__controls-zoomin"
                    onClick={() => zoomIn()}
                    aria-label={isMac ? "Zoom in, Command plus" : "Zoom in, Control Plus"}
                    title={isMac ? "Zoom in (⌘+)" : "Zoom in (Ctrl+Plus)"}
                    data-tauri-drag-region="false"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 32 32"
                      width={12}
                      height={12}
                      aria-hidden
                    >
                      <path d="M32 18.133H18.133V32h-4.266V18.133H0v-4.266h13.867V0h4.266v13.867H32z" />
                    </svg>
                  </ControlButton>
                  <ControlButton
                    type="button"
                    className="react-flow__controls-zoomout"
                    onClick={() => zoomOut()}
                    aria-label={isMac ? "Zoom out, Command minus" : "Zoom out, Control Minus"}
                    title={isMac ? "Zoom out (⌘−)" : "Zoom out (Ctrl+Minus)"}
                    data-tauri-drag-region="false"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 32 5"
                      width={12}
                      height={12}
                      aria-hidden
                    >
                      <path d="M0 0h32v4.2H0z" />
                    </svg>
                  </ControlButton>
                  <ControlButton
                    type="button"
                    className="react-flow__controls-fitview"
                    onClick={() => void fitAllWorkspacesInView()}
                    aria-label="Fit view — show all workspaces"
                    title={
                      isMac
                        ? "Fit view (⌘F) · show all workspaces"
                        : "Fit view (Ctrl+F) · show all workspaces"
                    }
                    data-tauri-drag-region="false"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 32 30"
                      width={12}
                      height={12}
                      aria-hidden
                    >
                      <path d="M3.692 4.63c0-.53.4-.938.939-.938h5.215V0H4.708C2.13 0 0 2.054 0 4.63v5.216h3.692V4.631zM27.354 0h-5.2v3.692h5.17c.53 0 .984.4.984.939v5.215H32V4.631A4.624 4.624 0 0027.354 0zm.954 24.83c0 .532-.4.94-.939.94h-5.215v3.768h5.215c2.577 0 4.631-2.13 4.631-4.707v-5.139h-3.692v5.139zm-23.677.94c-.531 0-.939-.4-.939-.94v-5.138H0v5.139c0 2.577 2.13 4.707 4.708 4.707h5.138V25.77H4.631z" />
                    </svg>
                  </ControlButton>
                  <ControlButton
                    type="button"
                    className="cc-map-flow-theme"
                    onClick={() => onSetThemePreference(themeControlNext)}
                    aria-label={themeControlAriaLabel}
                    title={themeControlTitle}
                    data-tauri-drag-region="false"
                  >
                    {themePreference === "system" ? (
                      <ThemeToggleMonitorIcon />
                    ) : themePreference === "light" ? (
                      <ThemeToggleSunIcon />
                    ) : (
                      <ThemeToggleMoonIcon />
                    )}
                  </ControlButton>
                  {onOpenBoard ? (
                    <ControlButton
                      type="button"
                      onClick={() => {
                        dismissMapChromeMenus();
                        onOpenBoard();
                      }}
                      aria-label="Open Board"
                      title="Board · discussions and tasks"
                      data-tauri-drag-region="false"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
                        <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </ControlButton>
                  ) : null}
                  {onToggleDebug ? (
                    <ControlButton
                      type="button"
                      className={`cc-map-toolbar__debug${
                        debugPanelOpen ? " is-active" : ""
                      }${hasDebugAlerts ? " cc-map-toolbar__debug--alert" : ""}`}
                      onClick={onToggleDebug}
                      aria-pressed={debugPanelOpen}
                      aria-label={debugPanelOpen ? "Hide debug panel" : "Open debug panel"}
                      title={
                        hasDebugAlerts
                          ? "Debug (warnings or errors)"
                          : "Debug — terminal and event log"
                      }
                      data-tauri-drag-region="false"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        {/* Lucide "terminal" (ISC) — https://lucide.dev/icons/terminal */}
                        <polyline points="4 17 10 11 4 5" />
                        <line x1="12" x2="20" y1="19" y2="19" />
                      </svg>
                    </ControlButton>
                  ) : null}
                </Controls>
                <CommandMinimapDock
                  dock={minimapDock}
                  setDock={setMinimapDock}
                  persistMinimap={minimapPersist}
                  onDockCustomized={() => {
                    setMinimapPersist(true);
                  }}
                  nodeColor={minimapNodeColor}
                  nodeClassName={minimapClassName}
                  maskColor={minimapMaskColor}
                  attentionActive={approvals.length > 0}
                  pendingApprovalCount={approvals.length}
                  flowContainerRef={flowWrapRef}
                  layoutRootRef={deckRef}
                  layoutObstructionKey={`${treePanelOpen && gitTreeBody != null ? 1 : 0}-${logCollapsed ? 1 : 0}-${threadDockExpanded ? 1 : 0}`}
                  onNodeClick={onMinimapNodeClick}
                />
              </ReactFlow>
            </div>
            {logCollapsed ? (
              <CommandCenterScorefeedOverlay
                rows={triageRows}
                onSelectEntry={onEventLogSelectEntry}
              />
            ) : null}
          </div>
          {threadDock}
        </div>

        {!logCollapsed ? (
          <>
            <div
              className="cc-event-log-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize log panel"
              onPointerDown={onEventLogPanelResizePointerDown}
              onPointerMove={onEventLogPanelResizePointerMove}
              onPointerUp={onEventLogPanelResizePointerUp}
              onPointerCancel={onEventLogPanelResizePointerUp}
              onLostPointerCapture={onEventLogPanelResizeLostPointerCapture}
            />
            <EventLogPanel
              rows={triageRows}
              onToggleCollapsed={onToggleThreadList}
              filter={triageFilter}
              onFilterChange={setTriageFilter}
              onSelectEntry={onEventLogSelectEntry}
              listError={
                activeWorkspaceId
                  ? threadListErrorByWorkspace[activeWorkspaceId] ?? null
                  : null
              }
            />
          </>
        ) : null}
      </div>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        workspacesSorted={workspacesSorted}
        threadsByWorkspace={threadsByWorkspace}
        activeWorkspaceId={activeWorkspaceId}
        activeThreadId={activeThreadId}
        onAddWorkspace={
          onAddWorkspace
            ? () => {
                dismissMapChromeMenus();
                onAddWorkspace();
              }
            : undefined
        }
        onCycleWorkspace={() => {
          dismissMapChromeMenus();
          void cycleWorkspace();
        }}
        onPreviousWorkspace={() => {
          dismissMapChromeMenus();
          void previousWorkspace();
        }}
        onNextWorkspace={() => {
          dismissMapChromeMenus();
          void cycleWorkspace();
        }}
        canCycleWorkspace={workspacesSorted.length > 1}
        onFitMap={() => {
          dismissMapChromeMenus();
          void fitAllWorkspacesInView();
        }}
        onResetLayout={() => {
          dismissMapChromeMenus();
          resetLayout();
        }}
        onToggleChanges={
          onToggleMapGitDiff
            ? () => {
                dismissMapChromeMenus();
                onToggleMapGitDiff();
              }
            : undefined
        }
        treePanelOpen={treePanelOpen}
        onToggleAgentDock={
          onToggleInspector
            ? () => {
                dismissMapChromeMenus();
                onToggleInspector();
              }
            : undefined
        }
        threadDockExpanded={threadDockExpanded}
        onToggleTriage={() => {
          dismissMapChromeMenus();
          onToggleThreadList();
        }}
        logCollapsed={logCollapsed}
        onFocusComposer={() => {
          dismissMapChromeMenus();
          onOpenInspectorChat();
        }}
        onNewThreadInActive={
          onNewThreadInActiveWorkspace
            ? () => {
                dismissMapChromeMenus();
                if (selectionData != null) {
                  onOpenInspectorChat();
                  return;
                }
                void onNewThreadInActiveWorkspace();
              }
            : undefined
        }
        hasActiveWorkspace={Boolean(
          activeWorkspaceId && workspacesSorted.some((w) => w.id === activeWorkspaceId),
        )}
        onJumpApproval={
          commandTargetApproval != null && !selectionIsCommandTarget
            ? () => {
                dismissMapChromeMenus();
                onJumpToCommandTarget();
              }
            : undefined
        }
        hasApprovalTarget={commandTargetApproval != null && !selectionIsCommandTarget}
        onCycleGitTabs={
          treePanelOpen && onGitPanelModeChange
            ? () => {
                dismissMapChromeMenus();
                cycleGitTreeMode();
              }
            : undefined
        }
        canCycleGitTabs={Boolean(treePanelOpen && onGitPanelModeChange)}
        onCycleTriageFilter={
          !logCollapsed
            ? () => {
                dismissMapChromeMenus();
                cycleTriageFilter();
              }
            : undefined
        }
        canCycleTriageFilter={!logCollapsed}
        onOpenCloud={onOpenCloud ? () => {
          dismissMapChromeMenus();
          onOpenCloud();
        } : undefined}
        onOpenBoard={onOpenBoard ? () => {
          dismissMapChromeMenus();
          onOpenBoard();
        } : undefined}
        onOpenAssignments={
          onOpenAssignments
            ? () => {
                dismissMapChromeMenus();
                onOpenAssignments();
              }
            : undefined
        }
        onOpenTeamService={
          onOpenTeamService
            ? () => {
                dismissMapChromeMenus();
                onOpenTeamService();
              }
            : undefined
        }
        onOpenStrategy={
          onOpenStrategy
            ? () => {
                dismissMapChromeMenus();
                onOpenStrategy();
              }
            : undefined
        }
        onResumeTutorial={
          onResumeTutorial
            ? () => {
                dismissMapChromeMenus();
                onResumeTutorial();
              }
            : undefined
        }
        onGoToWorkspace={onGoToWorkspaceFromPalette}
        onActivateAgent={(workspaceId, threadId) => {
          dismissMapChromeMenus();
          onEventLogSelectEntry(workspaceId, threadId);
        }}
      />

      <MapWaypointContextMenu
        open={waypointContextMenu != null}
        anchor={
          waypointContextMenu
            ? { x: waypointContextMenu.x, y: waypointContextMenu.y }
            : null
        }
        label={waypointContextMenu?.label ?? "Pin"}
        onClose={dismissMapChromeMenus}
        onDelete={() => {
          if (waypointContextMenu) {
            deleteWaypoint(waypointContextMenu.workspaceId, waypointContextMenu.waypointId);
          }
        }}
      />

      <MapThreadContextMenu
        open={threadMapMenu != null && threadMenuWorkspace != null}
        anchor={
          threadMapMenu ? { x: threadMapMenu.x, y: threadMapMenu.y } : null
        }
        threadId={threadMapMenu?.threadId ?? ""}
        threadName={threadMenuName}
        workspace={threadMenuWorkspace}
        onClose={dismissMapChromeMenus}
        onConnect={
          threadMenuWorkspace && !threadMenuWorkspace.connected && onConnectWorkspace
            ? () => {
                void onConnectWorkspace(threadMenuWorkspace);
              }
            : undefined
        }
        onNewThreadInWorkspace={
          threadMenuWorkspace && onNewThreadInWorkspace
            ? () => {
                void onNewThreadInWorkspace(threadMenuWorkspace.id);
              }
            : undefined
        }
        onFrameThisThread={
          threadMapMenu
            ? () => {
                const wId = threadMapMenu.workspaceId;
                const id = makeFlowNodeId(wId, threadMapMenu.threadId);
                void (async () => {
                  const ok = await runFit({ nodes: [{ id }], ...mapFitFrameOpts });
                  if (!ok) {
                    const wi = workspacesSorted.findIndex((e) => e.id === wId);
                    if (wi >= 0) {
                      setViewportToIsland(
                        wi,
                        MAP_FIT.workspaceIsland.padding,
                        prefersReducedMotion ? 0 : MAP_FIT.workspaceIsland.duration,
                      );
                    }
                  }
                })();
              }
            : undefined
        }
        onCopyThreadId={
          threadMapMenu
            ? () => {
                void navigator.clipboard.writeText(threadMapMenu.threadId).catch(() => {
                  /* ignore */
                });
              }
            : undefined
        }
        onArchive={
          threadMapMenu && onArchiveThread
            ? () => {
                void onArchiveThread(threadMapMenu.workspaceId, threadMapMenu.threadId);
              }
            : undefined
        }
      />

      <MapWorkspaceContextMenu
        open={workspaceMapMenu != null && workspaceForMapMenu != null}
        anchor={
          workspaceMapMenu
            ? { x: workspaceMapMenu.x, y: workspaceMapMenu.y }
            : null
        }
        workspace={workspaceForMapMenu}
        recentThreads={workspaceMenuRecentThreads}
        onClose={dismissMapChromeMenus}
        onConnect={
          workspaceForMapMenu && !workspaceForMapMenu.connected && onConnectWorkspace
            ? () => {
                onConnectWorkspace(workspaceForMapMenu);
              }
            : undefined
        }
        onNewIsolatedAgent={
          workspaceForMapMenu && onNewIsolatedAgent
            ? () => onNewIsolatedAgent(workspaceForMapMenu.id)
            : undefined
        }
        onToggleDepartment={
          workspaceForMapMenu && onUpdateWorkspaceSettings
            ? () => {
                const settings = workspaceForMapMenu.settings;
                onUpdateWorkspaceSettings(workspaceForMapMenu.id, {
                  ...settings,
                  isDepartment: !settings.isDepartment,
                });
              }
            : undefined
        }
        isDepartment={workspaceForMapMenu?.settings.isDepartment ?? false}
        onNewThread={
          workspaceForMapMenu && onNewThreadInWorkspace
            ? () => {
                void onNewThreadInWorkspace(workspaceForMapMenu.id);
              }
            : undefined
        }
        onSelectThread={(threadId) => {
          if (workspaceMapMenu) {
            onSelectThread(workspaceMapMenu.workspaceId, threadId);
          }
        }}
        onFrameWorkspace={() => {
          if (workspaceMapMenu) {
            frameWorkspaceZone(workspaceMapMenu.workspaceId);
          }
        }}
        onFocusWorkspace={
          workspaceMapMenu && onFocusWorkspace
            ? () => onFocusWorkspace(workspaceMapMenu.workspaceId)
            : undefined
        }
        onRevealInFileManager={
          workspaceForMapMenu
            ? () => {
                void revealItemInDir(workspaceForMapMenu.path).catch(() => {
                  /* ignore */
                });
              }
            : undefined
        }
        onCopyPath={
          workspaceForMapMenu
            ? () => {
                void navigator.clipboard
                  .writeText(workspaceForMapMenu.path)
                  .catch(() => {
                    /* ignore */
                  });
              }
            : undefined
        }
        onRemoveWorkspace={
          workspaceMapMenu && onRemoveWorkspace
            ? () => {
                void onRemoveWorkspace(workspaceMapMenu.workspaceId);
              }
            : undefined
        }
      />

      <MapPaneContextMenu
        open={paneMenu != null}
        anchor={paneMenu}
        onClose={dismissMapChromeMenus}
        onFitView={() => {
          void fitAllWorkspacesInView();
        }}
        onResetLayout={resetLayout}
        onAddWorkspace={onAddWorkspace}
        workspaces={workspacesForPaneMenu}
        onNewThreadInWorkspace={onNewThreadInWorkspace}
        onRemoveWorkspace={onRemoveWorkspace}
        minimapMode={minimapDock.mode}
        onShowMinimap={() => {
          setMinimapPersist(true);
          setMinimapDock((d) => ({ ...d, mode: "open" }));
        }}
        onHideMinimap={() => {
          setMinimapPersist(true);
          setMinimapDock((d) => ({ ...d, mode: "hidden" }));
        }}
      />
    </div>
  );
}

export function CommandCenterView(props: CommandCenterViewProps) {
  return (
    <ReactFlowProvider>
      <CommandCenterFlow {...props} />
    </ReactFlowProvider>
  );
}