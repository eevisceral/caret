import type { RunOutcome } from "../../types";
import type { Node } from "@xyflow/react";

/** Map agent figure layout: full pirate + chest vs compact skull (persisted idle). */
export type MapFigureMode = "full" | "skull";

/** Single visual/status bucket for nodes, minimap, and HUD alignment (RTS brief). */
export type UnitSituation =
  | "offline"
  | "attention"
  | "error"
  | "busy"
  | "review"
  | "unread"
  | "stale"
  | "idle";

/** React Flow node data — Kenney map figure + status; rich text via `title` / aria. */
export type AgentUnitNodeData = Record<string, unknown> & {
  threadId: string;
  workspaceId: string;
  workspaceName: string;
  name: string;
  /** Shared with workspace island procedural land / autotile. */
  islandSeed: number;
  /** Same hash as island canvas `decorSeed`: `workspace-decor|${workspaceId}` — keeps spawn off painted props. */
  mapDecorSeed: number;
  zoneOrigin: { x: number; y: number };
  /** Land tile (16px grid) for the pirate figure. */
  startCell: { tx: number; ty: number };
  /** When true, map figure uses RF `position` as-is (tile-centered agent anchor). Always true. */
  pirateAnchoredToLand: boolean;
  isProcessing: boolean;
  isReviewing: boolean;
  hasUnread: boolean;
  hasApprovalPending: boolean;
  modelBadge: string;
  activeToolCount: number;
  progressPercent: number | null;
  /** From TurnPlan steps; shown at full/expanded LOD only. */
  planStepLabel: string | null;
  lastMessagePreview: string;
  lastActivityMs: number;
  tokenTotal: number | null;
  workspaceConnected: boolean;
  /** Precomputed at node build from last transcript item (tool/diff failure). */
  transcriptLastItemFailed: boolean;
  outcome?: RunOutcome;
  /**
   * True when this thread is the global Approve/Enter/Backspace target but selection is elsewhere
   * (map-integrated cue replacing the old island attention strip).
   */
  isKeyboardCommandTarget: boolean;
  /** Compact skull after long idle on a persisted map pin; see `mapAgentFigureMode`. */
  mapFigureMode: MapFigureMode;
  /** Kenney figure for idle/non-skull; review/skull overrides in `PirateUnitSprite`. */
  pirateMapIdleGid: number;
};

export type AgentUnitNodeType = Node<AgentUnitNodeData, "agentUnit">;

/** Workspace island + HUD on the map (not a React Flow node — rendered in the world layer). */
export type WorkspaceMapIslandData = Record<string, unknown> & {
  workspaceId: string;
  name: string;
  path: string;
  /** Git branch when this workspace is the focused shell context; otherwise null. */
  branchLabel: string | null;
  connected: boolean;
  isActiveWorkspace: boolean;
  threadCount: number;
  pendingCount: number;
  runningCount: number;
  errorCount: number;
  anyProcessing: boolean;
  situation: UnitSituation;
  /** True when a keyboard approval target thread lives in this zone but another card is selected. */
  isKeyboardCommandTargetZone: boolean;
  /** Stable seed for procedural island art in the pirate map. */
  islandSeed: number;
};

/** Persisted map pin / camera bookmark (flow coordinates, workspace-local). */
export type MapWaypointNodeData = {
  waypointId: string;
  workspaceId: string;
  label: string;
  color: string;
};

export type MapWaypointNodeType = Node<MapWaypointNodeData, "mapWaypoint">;

/** One node per workspace zone: deck rect for overview/minimap (not the island art). */
export type MapZoneMinimapNodeData = { workspaceId: string };

export type MapZoneMinimapNodeType = Node<MapZoneMinimapNodeData, "mapZoneMinimap">;

export type CommandCenterFlowNode =
  | AgentUnitNodeType
  | MapWaypointNodeType
  | MapZoneMinimapNodeType;

export type EventLogSeverity = "info" | "success" | "warn" | "error";

export type EventLogEntry = {
  id: string;
  ts: number;
  workspaceId: string;
  workspaceLabel: string;
  threadId: string;
  threadLabel: string;
  message: string;
  severity: EventLogSeverity;
};

/**
 * Command Center right-rail triage: mutually exclusive phase per thread (see
 * `deriveCommandCenterTriageRow` in commandCenterDerive).
 * - waiting: approval pending or in-app review
 * - active: model/tools in flight
 * - completed: inactive, including idle, offline, and known terminal runs
 */
export type ThreadTriagePhase = "active" | "waiting" | "completed";

export type CommandCenterTriageRow = {
  id: string;
  ts: number;
  workspaceId: string;
  workspaceLabel: string;
  threadId: string;
  threadLabel: string;
  phase: ThreadTriagePhase;
  outcome?: RunOutcome;
  /** Primary preview (last activity). */
  previewMessage: string;
  /** When the last transcript item is a failure. */
  hasError: boolean;
  errorDetail?: string;
  workspaceConnected: boolean;
};
