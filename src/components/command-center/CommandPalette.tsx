import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ThreadSummary, WorkspaceInfo } from "../../types";
import { isMacPlatform } from "../../utils/platformPaths";
import { COMMAND_CENTER_HOTKEY_SECTIONS } from "./commandCenterHotkeys";
import {
  normalizePaletteQuery,
  scorePaletteRow,
  shouldShowPaletteShortcutLegend,
} from "./commandPaletteModel";

export type CommandPaletteProps = {
  open: boolean;
  onClose: () => void;
  workspacesSorted: WorkspaceInfo[];
  threadsByWorkspace: Record<string, ThreadSummary[]>;
  activeWorkspaceId: string | null;
  activeThreadId: string | null;

  onAddWorkspace?: () => void;
  onOpenBoard?: () => void;
  onOpenCloud?: () => void;
  onOpenAssignments?: () => void;
  onOpenStrategy?: () => void;
  onOpenTeamService?: () => void;
  onResumeTutorial?: () => void;
  onCycleWorkspace?: () => void;
  onPreviousWorkspace?: () => void;
  onNextWorkspace?: () => void;
  canCycleWorkspace: boolean;

  onFitMap: () => void;
  onResetLayout?: () => void;

  onToggleChanges?: () => void;
  treePanelOpen: boolean;

  onToggleAgentDock?: () => void;
  threadDockExpanded: boolean;

  onToggleTriage?: () => void;
  logCollapsed: boolean;

  onFocusComposer?: () => void;
  onNewThreadInActive?: () => void;
  hasActiveWorkspace: boolean;

  onJumpApproval?: () => void;
  hasApprovalTarget: boolean;

  onCycleGitTabs?: () => void;
  canCycleGitTabs: boolean;

  onCycleTriageFilter?: () => void;
  canCycleTriageFilter: boolean;

  onGoToWorkspace: (workspaceId: string) => void;
  onActivateAgent: (workspaceId: string, threadId: string) => void;
};

type PaletteRow = {
  id: string;
  group: "action" | "workspace" | "agent";
  title: string;
  subtitle?: string;
  kbd?: string;
  /** Present focus — not a keyboard shortcut; shown as a badge. */
  isCurrent?: boolean;
  score: number;
  tie: number;
  run: () => void;
};

const GROUP_ORDER: Record<PaletteRow["group"], number> = {
  action: 0,
  workspace: 1,
  agent: 2,
};

const GROUP_LABEL: Record<PaletteRow["group"], string> = {
  action: "Actions",
  workspace: "Workspaces",
  agent: "Agents",
};

function pathBasename(p: string): string {
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] || p;
}

export function CommandPalette({
  open,
  onClose,
  workspacesSorted,
  threadsByWorkspace,
  activeWorkspaceId,
  activeThreadId,
  onAddWorkspace,
  onOpenBoard,
  onOpenCloud,
  onOpenAssignments,
  onOpenStrategy,
  onOpenTeamService,
  onResumeTutorial,
  onCycleWorkspace,
  onPreviousWorkspace,
  onNextWorkspace,
  canCycleWorkspace,
  onFitMap,
  onResetLayout,
  onToggleChanges,
  treePanelOpen,
  onToggleAgentDock,
  threadDockExpanded,
  onToggleTriage,
  logCollapsed,
  onFocusComposer,
  onNewThreadInActive,
  hasActiveWorkspace,
  onJumpApproval,
  hasApprovalTarget,
  onCycleGitTabs,
  canCycleGitTabs,
  onCycleTriageFilter,
  canCycleTriageFilter,
  onGoToWorkspace,
  onActivateAgent,
}: CommandPaletteProps) {
  const titleId = useId();
  const searchId = useId();
  const listId = useId();
  const legendLabelId = useId();
  const legendPanelId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<PaletteRow[]>([]);
  const activeIndexRef = useRef(0);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [legendExpanded, setLegendExpanded] = useState(false);

  const isMac = typeof navigator !== "undefined" && isMacPlatform();
  const modK = isMac ? "⌘K" : "Ctrl+K";
  const modD = isMac ? "⌘D" : "Ctrl+D";
  const modF = isMac ? "⌘F" : "Ctrl+F";
  const modG = isMac ? "⌘G" : "Ctrl+G";
  const modJ = isMac ? "⌘J" : "Ctrl+J";
  const modL = isMac ? "⌘L" : "Ctrl+L";
  const modN = isMac ? "⌘N" : "Ctrl+N";
  const modO = isMac ? "⌘O" : "Ctrl+O";
  const modR = isMac ? "⌘R" : "Ctrl+R";
  const modSlash = isMac ? "⌘/" : "Ctrl+/";
  const modLeft = isMac ? "⌘←" : "Ctrl+Left";
  const modRight = isMac ? "⌘→" : "Ctrl+Right";
  const optModD = isMac ? "⌥⌘D" : "Alt+Ctrl+D";
  const optModL = isMac ? "⌥⌘L" : "Alt+Ctrl+L";

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setLegendExpanded(false);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open]);

  const runAndClose = useCallback(
    (fn: () => void) => {
      fn();
      onClose();
    },
    [onClose],
  );

  const rows = useMemo((): PaletteRow[] => {
    const q = query;
    const nq = normalizePaletteQuery(q);
    let tie = 0;
    const out: PaletteRow[] = [];

    const pushAction = (
      id: string,
      title: string,
      subtitle: string | undefined,
      kbd: string | undefined,
      keywords: string[],
      run: () => void,
    ) => {
      const fields = [title, subtitle ?? "", ...keywords];
      let score = scorePaletteRow(fields, q);
      if (nq === "" && score > 0) {
        score += 50;
      }
      if (score <= 0) {
        return;
      }
      tie += 1;
      out.push({
        id,
        group: "action",
        title,
        subtitle,
        kbd,
        score,
        tie,
        run: () => runAndClose(run),
      });
    };

    if (onAddWorkspace) {
      pushAction(
        "add-ws",
        "Add workspace…",
        "Pick a folder with the native dialog",
        undefined,
        ["add", "open", "new", "project", "folder", "import"],
        onAddWorkspace,
      );
    }

    if (onOpenBoard) {
      pushAction("board", "Open Board", "Workspace discussions and claimable tasks", undefined,
        ["board", "channels", "messages", "tasks", "handoff"], onOpenBoard);
    }

    if (onOpenCloud) {
      pushAction("cloud", "Cloud agents…", "Run a task on a GitHub repository and open a pull request", undefined,
        ["cloud", "remote", "github", "pull request", "bc"], onOpenCloud);
    }

    if (onOpenAssignments) {
      pushAction(
        "assignments",
        "Recurring assignments…",
        "Watch a GitHub branch for failing checks and dispatch repair agents",
        undefined,
        ["assign", "recurring", "ci", "schedule", "automation", "standing"],
        onOpenAssignments,
      );
    }

    if (onResumeTutorial) {
      pushAction(
        "resume-tutorial",
        "Resume tutorial",
        "Show the getting-started mission strip again",
        undefined,
        ["tutorial", "mission", "getting started", "help", "learn"],
        onResumeTutorial,
      );
    }

    if (onOpenStrategy) {
      pushAction(
        "strategy",
        "Strategy…",
        "Goals, resources, and the org's stats",
        undefined,
        ["goals", "stats", "progress", "rank", "budget", "strategy"],
        onOpenStrategy,
      );
    }

    if (onOpenTeamService) {
      pushAction(
        "team-service",
        "Team service…",
        "Shared control state, identities, and audit for handoff",
        undefined,
        ["team", "service", "handoff", "identity", "audit", "governance"],
        onOpenTeamService,
      );
    }

    if (canCycleWorkspace && onCycleWorkspace) {
      pushAction(
        "cycle-ws",
        "Cycle workspace",
        "Next project on the map (same as Next)",
        modSlash,
        ["switch", "next", "workspace", "project", "slash"],
        onCycleWorkspace,
      );
    }

    if (canCycleWorkspace && onPreviousWorkspace) {
      pushAction(
        "prev-ws",
        "Previous workspace",
        "Prior project on the map",
        modLeft,
        ["back", "prior", "left", "workspace", "project"],
        onPreviousWorkspace,
      );
    }

    if (canCycleWorkspace && onNextWorkspace) {
      pushAction(
        "next-ws",
        "Next workspace",
        "Next project on the map (same as Cycle)",
        modRight,
        ["forward", "right", "workspace", "project"],
        onNextWorkspace,
      );
    }

    if (hasActiveWorkspace && onNewThreadInActive) {
      pushAction(
        "new-agent",
        "New agent",
        "Spawn an agent in the focused workspace",
        modN,
        ["compose", "thread", "spawn", "create"],
        onNewThreadInActive,
      );
    }

    if (onFocusComposer) {
      pushAction(
        "focus-composer",
        "Focus composer",
        "Open Agent panel and focus input",
        modO,
        ["chat", "type", "write", "agent"],
        onFocusComposer,
      );
    }

    pushAction(
      "fit-map",
      "Fit view",
      "Show all workspaces in the map (same as the map Fit control)",
      modF,
      ["map", "zoom", "fit", "frame", "view", "all"],
      onFitMap,
    );

    if (onResetLayout) {
      pushAction(
        "reset-layout",
        "Reset layout",
        "Reposition agents on the map",
        modR,
        ["layout", "reset", "arrange"],
        onResetLayout,
      );
    }

    if (onToggleChanges) {
      pushAction(
        "toggle-changes",
        treePanelOpen ? "Hide Changes" : "Show Changes",
        "Working tree and history",
        modD,
        ["git", "diff", "changes", "files"],
        onToggleChanges,
      );
    }

    if (canCycleGitTabs && onCycleGitTabs) {
      pushAction(
        "cycle-git",
        "Cycle Diff / Commits",
        "While Changes is open",
        optModD,
        ["commits", "history", "log", "diff"],
        onCycleGitTabs,
      );
    }

    if (onToggleAgentDock) {
      pushAction(
        "toggle-dock",
        threadDockExpanded ? "Hide Agent dock" : "Show Agent dock",
        "Transcript and composer under the map",
        modG,
        ["dock", "panel", "agent", "composer", "chat"],
        onToggleAgentDock,
      );
    }

    if (onToggleTriage) {
      pushAction(
        "toggle-triage",
        logCollapsed ? "Show Triage" : "Hide Triage",
        "Active · Waiting · Done — all map agents",
        modL,
        ["log", "triage", "threads", "rail"],
        onToggleTriage,
      );
    }

    if (canCycleTriageFilter && onCycleTriageFilter) {
      pushAction(
        "cycle-triage",
        "Cycle Triage tab",
        "Active · Waiting · Done",
        optModL,
        ["filter", "tab", "triage"],
        onCycleTriageFilter,
      );
    }

    if (hasApprovalTarget && onJumpApproval) {
      pushAction(
        "jump-approval",
        "Jump to pending approval",
        "Agent waiting for review",
        modJ,
        ["approve", "pending", "queue"],
        onJumpApproval,
      );
    }

    for (const w of workspacesSorted) {
      const base = pathBasename(w.path);
      const fields = [w.name, w.path, base, "workspace", "project"];
      const score = scorePaletteRow(fields, q);
      if (score <= 0) {
        continue;
      }
      tie += 1;
      const isActive = w.id === activeWorkspaceId;
      out.push({
        id: `ws-${w.id}`,
        group: "workspace",
        title: w.name,
        subtitle: base !== w.name ? w.path : undefined,
        isCurrent: isActive,
        score,
        tie,
        run: () => runAndClose(() => onGoToWorkspace(w.id)),
      });
    }

    const allThreads: Array<{ workspaceId: string; t: ThreadSummary; wsName: string }> = [];
    for (const w of workspacesSorted) {
      for (const t of threadsByWorkspace[w.id] ?? []) {
        allThreads.push({ workspaceId: w.id, t, wsName: w.name });
      }
    }
    allThreads.sort((a, b) => b.t.updatedAt - a.t.updatedAt);
    const recentCut = nq === "" ? allThreads.slice(0, 8) : allThreads;

    for (const { workspaceId, t, wsName } of recentCut) {
      const fields = [t.name, wsName, "agent", "thread"];
      const score = scorePaletteRow(fields, q);
      if (score <= 0) {
        continue;
      }
      tie += 1;
      const isSel = workspaceId === activeWorkspaceId && t.id === activeThreadId;
      out.push({
        id: `ag-${workspaceId}-${t.id}`,
        group: "agent",
        title: t.name,
        subtitle: wsName,
        isCurrent: isSel,
        score,
        tie,
        run: () => runAndClose(() => onActivateAgent(workspaceId, t.id)),
      });
    }

    out.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      const g = GROUP_ORDER[a.group] - GROUP_ORDER[b.group];
      if (g !== 0) {
        return g;
      }
      return a.tie - b.tie;
    });

    return out;
  }, [
    query,
    workspacesSorted,
    threadsByWorkspace,
    activeWorkspaceId,
    activeThreadId,
    onAddWorkspace,
    onOpenBoard,
    onOpenCloud,
  onOpenAssignments,
    onOpenStrategy,
    onOpenTeamService,
    onResumeTutorial,
    onCycleWorkspace,
    onPreviousWorkspace,
    onNextWorkspace,
    canCycleWorkspace,
    onFitMap,
    onResetLayout,
    onToggleChanges,
    treePanelOpen,
    onToggleAgentDock,
    threadDockExpanded,
    onToggleTriage,
    logCollapsed,
    onFocusComposer,
    onNewThreadInActive,
    hasActiveWorkspace,
    onJumpApproval,
    hasApprovalTarget,
    onCycleGitTabs,
    canCycleGitTabs,
    onCycleTriageFilter,
    canCycleTriageFilter,
    onGoToWorkspace,
    onActivateAgent,
    runAndClose,
    modD,
    modF,
    modG,
    modJ,
    modL,
    modN,
    modO,
    modR,
    modSlash,
    modLeft,
    modRight,
    optModD,
    optModL,
  ]);

  rowsRef.current = rows;
  activeIndexRef.current = activeIndex;

  useLayoutEffect(() => {
    setActiveIndex((i) => (rows.length === 0 ? 0 : Math.min(i, rows.length - 1)));
  }, [rows.length]);

  const activeId = rows[activeIndex]?.id;

  useLayoutEffect(() => {
    if (!open || rows.length === 0 || !activeId) {
      return;
    }
    const el = document.getElementById(`cc-palette-${activeId}`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, activeId, rows.length]);

  const showLegend = shouldShowPaletteShortcutLegend(query);

  const onKeyDownCapture = useCallback(
    (e: React.KeyboardEvent) => {
      const navModifiers = e.shiftKey || e.altKey || e.metaKey || e.ctrlKey;
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
        if (navModifiers) {
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          const n = rowsRef.current.length;
          if (n === 0) {
            return;
          }
          setActiveIndex((i) => (i + 1) % n);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const n = rowsRef.current.length;
          if (n === 0) {
            return;
          }
          setActiveIndex((i) => (i - 1 + n) % n);
          return;
        }
        if (e.key === "Home") {
          const n = rowsRef.current.length;
          if (n === 0) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex(0);
          return;
        }
        if (e.key === "End") {
          const n = rowsRef.current.length;
          if (n === 0) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex(n - 1);
          return;
        }
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const row = rowsRef.current[activeIndexRef.current];
        row?.run();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    },
    [onClose],
  );

  if (!open) {
    return null;
  }

  return (
    <div
      className="cc-command-palette-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="cc-command-palette"
        data-caret-command-palette="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDownCapture={onKeyDownCapture}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="cc-command-palette__header">
          <h2 className="cc-command-palette__title cc-font-display" id={titleId}>
            Command
          </h2>
          <p
            className="cc-command-palette__hint cc-font-mono"
            title="Home and End jump to first or last result."
          >
            <kbd className="cc-kbd">{modK}</kbd> · <kbd className="cc-kbd">↑</kbd>
            <kbd className="cc-kbd">↓</kbd> · <kbd className="cc-kbd">Enter</kbd> ·{" "}
            <kbd className="cc-kbd">Esc</kbd>
          </p>
        </header>
        <input
          ref={inputRef}
          id={searchId}
          type="search"
          className="cc-command-palette__search cc-font-body"
          role="combobox"
          aria-label="Search commands and workspaces"
          aria-expanded={true}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            rows[activeIndex] ? `cc-palette-${rows[activeIndex].id}` : undefined
          }
          placeholder="Search workspaces, agents, actions…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <div
          id={listId}
          className="cc-command-palette__list"
          role="listbox"
          aria-label="Results"
        >
          {rows.length === 0 ? (
            <p className="cc-command-palette__empty cc-font-mono" role="status">
              No matches
            </p>
          ) : (
            (() => {
              let lastGroup: PaletteRow["group"] | null = null;
              return rows.map((row, idx) => {
                const showHeading = row.group !== lastGroup;
                lastGroup = row.group;
                const selected = idx === activeIndex;
                return (
                  <div key={row.id} className="cc-command-palette__group-chunk">
                    {showHeading ? (
                      <div className="cc-command-palette__group-label cc-font-mono" role="presentation">
                        {GROUP_LABEL[row.group]}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      id={`cc-palette-${row.id}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={selected}
                      className={
                        "cc-command-palette__row" + (selected ? " is-active" : "")
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => row.run()}
                    >
                      <span className="cc-command-palette__row-main">
                        <span className="cc-command-palette__row-title">{row.title}</span>
                        {row.subtitle ? (
                          <span
                            className="cc-command-palette__row-sub"
                            title={row.subtitle}
                          >
                            {row.subtitle}
                          </span>
                        ) : null}
                      </span>
                      <span className="cc-command-palette__row-meta">
                        {row.isCurrent ? (
                          <span className="cc-command-palette__current-badge cc-font-mono">
                            Current
                          </span>
                        ) : null}
                        {row.kbd ? (
                          <kbd className="cc-kbd cc-command-palette__row-kbd">{row.kbd}</kbd>
                        ) : null}
                      </span>
                    </button>
                  </div>
                );
              });
            })()
          )}
        </div>

        {showLegend ? (
          <div className="cc-command-palette__legend">
            <button
              type="button"
              id={legendLabelId}
              className="cc-command-palette__legend-toggle cc-font-mono"
              aria-expanded={legendExpanded}
              aria-controls={legendPanelId}
              onClick={() => setLegendExpanded((v) => !v)}
            >
              <span
                className={
                  "cc-command-palette__legend-chevron" + (legendExpanded ? " is-open" : "")
                }
                aria-hidden
              >
                ▸
              </span>
              Keyboard shortcuts
            </button>
            <div
              id={legendPanelId}
              className="cc-command-palette__legend-panel"
              role="region"
              aria-labelledby={legendLabelId}
              hidden={!legendExpanded}
            >
              <div className="cc-command-palette__legend-scroll">
                {COMMAND_CENTER_HOTKEY_SECTIONS.map((sec) => (
                  <div key={sec.id} className="cc-command-palette__legend-section">
                    <h3 className="cc-command-palette__legend-section-title cc-font-display">
                      {sec.title}
                    </h3>
                    <div className="cc-command-palette__legend-grid">
                      {sec.rows.map((row, rowIdx) => {
                        if (row.kind === "status") {
                          return (
                            <div
                              key={`${sec.id}-status-${rowIdx}`}
                              className="cc-command-palette__legend-status"
                              role="list"
                              aria-label="Meaning of status labels on the map and deck"
                            >
                              {row.pairs.map((p) => (
                                <div
                                  key={`${sec.id}-${p.chip}`}
                                  className="cc-command-palette__legend-status-pair"
                                  role="listitem"
                                >
                                  <span className="cc-command-palette__legend-status-chip cc-font-mono">
                                    {p.chip}
                                  </span>
                                  <span className="cc-command-palette__legend-status-meaning">
                                    {p.meaning}
                                  </span>
                                </div>
                              ))}
                            </div>
                          );
                        }
                        return (
                          <div
                            key={`${sec.id}-kbd-${rowIdx}-${row.kbd}`}
                            className="cc-command-palette__legend-row"
                          >
                            <div className="cc-command-palette__legend-kbd-col">
                              <kbd className="cc-kbd cc-command-palette__legend-kbd">{row.kbd}</kbd>
                            </div>
                            <p className="cc-command-palette__legend-desc">{row.desc}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
