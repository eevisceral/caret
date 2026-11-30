import type { EventLogEntry } from "./commandCenterTypes";

export type DeckIslandLogStripProps = {
  entry: EventLogEntry;
  onActivate: (workspaceId: string, threadId: string) => void;
};

/** Latest event-log summary: jump to agent on activate (same data as the log rail). */
export function DeckIslandLogStrip({ entry, onActivate }: DeckIslandLogStripProps) {
  const attention = entry.severity === "warn" || entry.severity === "error";
  const label = `${entry.threadLabel} · ${entry.message}`;

  return (
    <button
      type="button"
      className={`cc-island-log${attention ? " cc-island-log--attention" : ""}`}
      data-tauri-drag-region="false"
      data-testid="cc-resource-hud"
      data-cc-onboarding="resource-hud"
      title={`${label} · L log`}
      aria-label={`${label}. Jump to agent.`}
      onClick={() => onActivate(entry.workspaceId, entry.threadId)}
    >
      <span
        className={`cc-island-log__dot cc-island-log__dot--${entry.severity}${attention ? " cc-island-log__dot--pulse" : ""}`}
        aria-hidden
      />
      <span className="cc-island-log__text">{entry.message}</span>
      <span className="cc-island-log__thread">{entry.threadLabel}</span>
    </button>
  );
}
