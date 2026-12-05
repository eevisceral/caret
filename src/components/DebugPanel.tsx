import { memo, useId, useMemo } from "react";
import { DebugTerminalView } from "./DebugTerminalView";
import type { DebugEntry } from "../types";

export type DebugViewMode = "terminal" | "log";

type DebugPanelProps = {
  entries: DebugEntry[];
  /** When false, the strip is hidden (toolbar / Esc) but terminals stay mounted. */
  isOpen: boolean;
  viewMode: DebugViewMode;
  onViewModeChange: (mode: DebugViewMode) => void;
  onClose: () => void;
  onClear: () => void;
  onCopy: () => void;
  activeWorkspaceId: string | null;
};

function formatPayload(payload: unknown) {
  if (payload === undefined) {
    return "";
  }
  if (typeof payload === "string") {
    return payload;
  }
  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
}

const DebugLogRow = memo(function DebugLogRow({ entry }: { entry: DebugEntry }) {
  const timeLabel = useMemo(
    () => new Date(entry.timestamp).toLocaleTimeString(),
    [entry.timestamp],
  );
  const payloadText = useMemo(() => formatPayload(entry.payload), [entry.payload]);

  return (
    <div className="debug-row">
      <div className="debug-meta">
        <span className={`debug-source ${entry.source}`}>{entry.source}</span>
        <span className="debug-time">{timeLabel}</span>
        <span className="debug-label">{entry.label}</span>
      </div>
      {entry.payload !== undefined && payloadText !== "" ? (
        <pre className="debug-payload">{payloadText}</pre>
      ) : null}
    </div>
  );
});

function IconCopy() {
  /* Back sheet = L path; front = rect (Lucide copy). Stroke from `.debug-panel__icon` CSS. */
  return (
    <svg className="debug-panel__icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
      <rect width="14" height="14" x="8" y="8" rx="2" />
    </svg>
  );
}

function IconClearLog() {
  /* Lucide `Trash` (lighter than Trash2; same stroke as copy/close via CSS). */
  return (
    <svg className="debug-panel__icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg className="debug-panel__icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function DebugPanel({
  entries,
  isOpen,
  viewMode,
  onViewModeChange,
  onClose,
  onClear,
  onCopy,
  activeWorkspaceId,
}: DebugPanelProps) {
  const titleId = useId();
  const mainBodyId = useId();

  return (
    <section
      className={`debug-panel${viewMode === "terminal" ? " debug-panel--terminal" : " debug-panel--log"}${
        isOpen ? "" : " debug-panel--hidden"
      }`}
      role="region"
      aria-labelledby={viewMode === "log" && isOpen ? titleId : undefined}
      aria-label={viewMode === "terminal" ? "In-app terminal" : undefined}
      aria-describedby={isOpen ? mainBodyId : undefined}
      aria-hidden={!isOpen}
    >
      <div className="debug-header">
        <div className="debug-header__main">
          <div className="debug-header__left">
            {viewMode === "log" ? (
              <div className="debug-title" id={titleId}>
                Debug
                {entries.length > 0 ? (
                  <span className="debug-title__count" aria-label={`${entries.length} events`}>
                    {entries.length}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="debug-view-toggle" role="group" aria-label="Debug panel view">
            <button
              type="button"
              className={`debug-view-toggle__btn${viewMode === "terminal" ? " is-active" : ""}`}
              onClick={() => onViewModeChange("terminal")}
            >
              Terminal
            </button>
            <button
              type="button"
              className={`debug-view-toggle__btn${viewMode === "log" ? " is-active" : ""}`}
              onClick={() => onViewModeChange("log")}
            >
              Log
            </button>
          </div>
          <div className="debug-actions">
            <div
              className={`debug-actions__log-pair${viewMode === "log" ? "" : " is-hidden"}`}
              aria-hidden={viewMode !== "log"}
            >
              <button
                type="button"
                className="ghost debug-panel__icon-btn"
                onClick={onCopy}
                disabled={entries.length === 0 || viewMode !== "log"}
                tabIndex={viewMode === "log" ? 0 : -1}
                title="Copy support log"
                aria-label="Copy support log to clipboard"
              >
                <IconCopy />
              </button>
              <button
                type="button"
                className="ghost debug-panel__icon-btn"
                onClick={onClear}
                disabled={entries.length === 0 || viewMode !== "log"}
                tabIndex={viewMode === "log" ? 0 : -1}
                title="Clear log"
                aria-label="Clear log"
              >
                <IconClearLog />
              </button>
            </div>
            <button
              type="button"
              className="ghost debug-panel__icon-btn"
              onClick={onClose}
              title="Hide (Esc)"
              aria-label="Hide debug panel"
            >
              <IconClose />
            </button>
          </div>
        </div>
      </div>
      <div className="debug-panel__body" id={mainBodyId}>
        <div
          className="debug-list"
          style={{ display: viewMode === "log" ? "flex" : "none" }}
          aria-hidden={viewMode !== "log"}
        >
          {entries.length === 0 ? (
            <div className="debug-empty">No debug events yet.</div>
          ) : (
            entries.map((entry) => <DebugLogRow key={entry.id} entry={entry} />)
          )}
        </div>
        <div
          className="debug-panel-terminal-wrap"
          style={{ display: viewMode === "terminal" ? "flex" : "none" }}
          aria-hidden={viewMode !== "terminal"}
        >
          <DebugTerminalView
            key={activeWorkspaceId ?? "no-workspace"}
            activeWorkspaceId={activeWorkspaceId}
            terminalViewVisible={isOpen && viewMode === "terminal"}
          />
        </div>
      </div>
    </section>
  );
}
