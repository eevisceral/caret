import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CommandCenterTriageRow } from "./commandCenterTypes";

export type { CommandCenterTriageRow };

function formatLogAge(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 10) {
    return "now";
  }
  if (s < 60) {
    return `${s}s`;
  }
  const m = Math.floor(s / 60);
  if (m < 60) {
    return `${m}m`;
  }
  const h = Math.floor(m / 60);
  if (h < 48) {
    return `${h}h`;
  }
  const d = Math.floor(h / 24);
  return `${d}d`;
}

/** Right-rail agent triage tabs (mutually exclusive filter by `CommandCenterTriageRow.phase`). */
export type TriageFilter = "active" | "waiting" | "completed";

type EventLogPanelProps = {
  rows: CommandCenterTriageRow[];
  onSelectEntry: (workspaceId: string, threadId: string) => void;
  onToggleCollapsed: () => void;
  filter: TriageFilter;
  onFilterChange: (next: TriageFilter) => void;
  listError?: string | null;
};

const TRIAGE_TAB_OPTIONS = [
  ["active", "Active"],
  ["waiting", "Waiting"],
  ["completed", "Inactive"],
] as const;

function emptyTriageMessage(totalRows: number, filter: TriageFilter): string {
  if (totalRows === 0) {
    return "No agents yet. Add a workspace, then spawn an agent. It shows up here.";
  }
  if (filter === "active") {
    return "Nothing in flight. Check Waiting for prompts, or Inactive for idle agents.";
  }
  if (filter === "waiting") {
    return "Nothing needs you right now—approvals and reviews show up here.";
  }
  return "No idle agents in this bucket. Active or Waiting may have work.";
}

function rowVisualKind(row: CommandCenterTriageRow): "error" | "warn" | "success" | "info" {
  if (row.hasError) {
    return "error";
  }
  if (row.phase === "waiting") {
    return "warn";
  }
  if (row.phase === "active") {
    return "success";
  }
  return "info";
}

export function EventLogPanel({
  rows,
  onSelectEntry,
  onToggleCollapsed,
  filter,
  onFilterChange,
  listError = null,
}: EventLogPanelProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [pauseScroll, setPauseScroll] = useState(false);
  const [, setAgeTick] = useState(0);
  const listId = useId();
  const summaryId = `${listId}-summary`;

  const counts = useMemo(() => {
    let active = 0;
    let waiting = 0;
    let completed = 0;
    for (const r of rows) {
      if (r.phase === "active") {
        active++;
      } else if (r.phase === "waiting") {
        waiting++;
      } else {
        completed++;
      }
    }
    return { active, waiting, completed, total: rows.length };
  }, [rows]);

  const filteredRows = useMemo(() => rows.filter((r) => r.phase === filter), [rows, filter]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const id = window.setInterval(() => setAgeTick((n) => n + 1), 20_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (pauseScroll || !listRef.current) {
      return;
    }
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [filteredRows, pauseScroll]);

  const handleClick = useCallback(
    (e: CommandCenterTriageRow) => {
      onSelectEntry(e.workspaceId, e.threadId);
    },
    [onSelectEntry],
  );

  const tabCount = (id: TriageFilter): number => {
    if (id === "active") {
      return counts.active;
    }
    if (id === "waiting") {
      return counts.waiting;
    }
    return counts.completed;
  };

  return (
    <aside
      className="cc-event-log"
      aria-labelledby={summaryId}
      data-cc-onboarding="event-log"
    >
      <header className="cc-event-log__head">
        <div className="cc-event-log__toolbar">
          <div id={summaryId} className="cc-event-log__titleline">
            <span className="cc-event-log__title cc-font-mono">Triage</span>
            {rows.length > 0 ? (
              <span className="cc-event-log__count">{counts.total}</span>
            ) : null}
          </div>
          <button
            type="button"
            className="cc-event-log__collapse cc-font-mono"
            onClick={onToggleCollapsed}
            aria-expanded="true"
            aria-controls={listId}
            title="Collapse triage"
          >
            <span className="cc-event-log__collapse-label">Hide</span>
            <span aria-hidden> ▶</span>
          </button>
        </div>
        <div className="cc-event-log__filters" role="group" aria-label="Filter agents by status">
          {TRIAGE_TAB_OPTIONS.map(([id, label]) => {
            const n = tabCount(id);
            return (
              <button
                key={id}
                type="button"
                className={`cc-event-log__filter ${filter === id ? "is-active" : ""}`}
                aria-pressed={filter === id}
                aria-label={`${label}, ${n} agents`}
                onClick={() => onFilterChange(id)}
              >
                {label}
                <span className="cc-event-log__filter-count" aria-hidden>
                  {" "}
                  {n}
                </span>
              </button>
            );
          })}
        </div>
      </header>
      <ul
        ref={listRef}
        id={listId}
        className="cc-event-log__list cc-font-mono"
        onPointerEnter={() => setPauseScroll(true)}
        onPointerLeave={() => setPauseScroll(false)}
        onFocusCapture={() => setPauseScroll(true)}
        onBlurCapture={(ev) => {
          if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
            setPauseScroll(false);
          }
        }}
      >
        {filteredRows.length === 0 ? (
          <li className="cc-event-log__empty-li">
            <p className="cc-event-log__empty" role={listError ? "alert" : undefined}>
              {listError?.trim() || emptyTriageMessage(rows.length, filter)}
            </p>
          </li>
        ) : (
          filteredRows.map((e) => {
            const vk = rowVisualKind(e);
            const msg = e.hasError && e.errorDetail ? e.errorDetail : e.previewMessage;
            const status = !e.workspaceConnected ? "offline" :
              e.outcome === "unknown" ? "outcome unknown" :
              e.outcome === "cancelled" ? "canceled" :
              e.hasError ? "failed" : null;
            return (
              <li key={e.id} className="cc-event-log__li">
                <button
                  type="button"
                  className={`cc-event-log__row cc-event-log__row--${vk} ${
                    !e.workspaceConnected ? "cc-event-log__row--offline" : ""
                  }`}
                  onClick={() => handleClick(e)}
                >
                  <span className={`cc-event-log__dot cc-event-log__dot--${vk}`} aria-hidden />
                  <span className="cc-event-log__time">{formatLogAge(e.ts)}</span>
                  <span
                    className="cc-event-log__agent"
                    title={`${e.workspaceLabel} · ${e.threadLabel}`}
                  >
                    {e.workspaceLabel.length > 12
                      ? `${e.workspaceLabel.slice(0, 11)}…`
                      : e.workspaceLabel}
                    <span className="cc-event-log__agent-sep" aria-hidden>
                      {" "}
                      ·{" "}
                    </span>
                    {e.threadLabel}
                    {status ? (
                      <span className="cc-event-log__offline-mark"> · {status}</span>
                    ) : null}
                  </span>
                  <span className="cc-event-log__msg">{msg}</span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </aside>
  );
}
