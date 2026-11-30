import { useId, type ReactNode } from "react";
import { isMacPlatform } from "../../utils/platformPaths";
import type { MapTreeMode } from "./mapTreeMode";

export type GitTreeTab = MapTreeMode;

const TREE_TABS = [
  ["diff", "Diff"],
  ["log", "Commits"],
] as const;

type TreePanelProps = {
  open: boolean;
  onToggle: () => void;
  mode: GitTreeTab;
  onModeChange: (mode: GitTreeTab) => void;
  /** Files with working-tree changes; shown on the Diff tab (Triage-style count). */
  diffChangedFileCount: number;
  children: ReactNode;
};

export function TreePanel({
  open,
  onToggle,
  mode,
  onModeChange,
  diffChangedFileCount,
  children,
}: TreePanelProps) {
  const baseId = useId();
  const summaryId = `${baseId}-summary`;
  const bodyId = `${baseId}-body`;
  const tabPanelLabelledBy = `${baseId}-tab-${mode}`;

  if (!open) {
    return null;
  }

  const isMac = isMacPlatform();
  const hideChangesHint = isMac ? "Hide Changes (⌘D)" : "Hide Changes (Ctrl+D)";

  return (
    <aside
      className="cc-tree-panel"
      aria-labelledby={summaryId}
      data-cc-onboarding="tree-panel"
    >
      <header className="cc-tree-panel__head">
        <div className="cc-event-log__toolbar">
          <div id={summaryId} className="cc-event-log__titleline">
            <span className="cc-event-log__title cc-font-mono">Changes</span>
          </div>
          <button
            type="button"
            className="cc-event-log__collapse cc-font-mono"
            onClick={onToggle}
            aria-expanded="true"
            aria-controls={bodyId}
            title={hideChangesHint}
          >
            <span className="cc-event-log__collapse-label">Hide</span>
            <span aria-hidden> ▶</span>
          </button>
        </div>
        <div className="cc-event-log__filters" role="tablist" aria-label="Diff or commits">
          {TREE_TABS.map(([id, label]) => {
            const isDiff = id === "diff";
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`${baseId}-tab-${id}`}
                tabIndex={mode === id ? 0 : -1}
                aria-selected={mode === id}
                aria-controls={bodyId}
                className={`cc-event-log__filter ${mode === id ? "is-active" : ""}`}
                aria-label={
                  isDiff
                    ? `Diff, ${diffChangedFileCount} file${
                        diffChangedFileCount === 1 ? "" : "s"
                      } changed`
                    : "Commits, commit history"
                }
                onClick={() => onModeChange(id)}
              >
                {label}
                {isDiff ? (
                  <span className="cc-event-log__filter-count" aria-hidden>
                    {" "}
                    {diffChangedFileCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>
      <div
        id={bodyId}
        className="cc-tree-panel__body"
        role="tabpanel"
        aria-labelledby={tabPanelLabelledBy}
      >
        {children}
      </div>
    </aside>
  );
}
