import { useEffect, useMemo, useState } from "react";
import type { CommandCenterTriageRow } from "./commandCenterTypes";
import { recentCommandCenterTriageRows } from "./commandCenterDerive";

type CommandCenterScorefeedOverlayProps = {
  rows: CommandCenterTriageRow[];
  onSelectEntry: (workspaceId: string, threadId: string) => void;
};

function scorefeedItemClass(row: CommandCenterTriageRow): string {
  if (row.hasError) {
    return "error";
  }
  switch (row.phase) {
    case "waiting":
      return "warn";
    case "active":
      return "info";
    case "completed":
      return "info";
    default:
      return "info";
  }
}

function scorefeedLabel(row: CommandCenterTriageRow): string {
  if (!row.workspaceConnected) return "Offline";
  if (row.outcome === "unknown") return "Outcome unknown";
  if (row.outcome === "cancelled") return "Canceled";
  if (row.hasError) {
    return "Error";
  }
  switch (row.phase) {
    case "waiting":
      return "Waiting";
    case "active":
      return "Active";
    case "completed":
      return "Inactive";
    default:
      return "";
  }
}

export function CommandCenterScorefeedOverlay({
  rows,
  onSelectEntry,
}: CommandCenterScorefeedOverlayProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(id);
  }, []);

  const visibleRows = useMemo(
    () => recentCommandCenterTriageRows(rows, { nowMs, maxAgeMs: 15_000, limit: 5 }),
    [rows, nowMs],
  );

  if (visibleRows.length === 0) {
    return null;
  }

  return (
    <aside className="cc-scorefeed" aria-live="polite" aria-label="Recent agent activity">
      {visibleRows
        .slice()
        .reverse()
        .map((row) => {
          const sev = scorefeedItemClass(row);
          const msg = row.hasError && row.errorDetail ? row.errorDetail : row.previewMessage;
          const status = scorefeedLabel(row);
          const tipParts = [row.workspaceLabel, row.threadLabel, status, msg].filter(Boolean);
          const tip = tipParts.join(" · ");
          return (
            <button
              key={`${row.id}-${row.ts}`}
              type="button"
              className={`cc-scorefeed__item cc-scorefeed__item--${sev}`}
              onClick={() => onSelectEntry(row.workspaceId, row.threadId)}
              title={tip}
              aria-label={tip}
            >
              <span className={`cc-scorefeed__dot cc-scorefeed__dot--${sev}`} aria-hidden />
              <span className="cc-scorefeed__thread">{row.threadLabel}</span>
              <span className="cc-scorefeed__msg">{msg}</span>
            </button>
          );
        })}
    </aside>
  );
}
