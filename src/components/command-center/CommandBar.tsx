import type { ApprovalRequest } from "../../types";
import { isMacPlatform } from "../../utils/platformPaths";
import type { AgentUnitNodeData } from "./commandCenterTypes";
import { DeckIslandThreadStatus } from "./DeckIslandThreadStatus";

/** Token usage only — model lives elsewhere (composer / inspector). */
function tokenUsageLabel(d: AgentUnitNodeData): string | null {
  if (d.tokenTotal == null || Number.isNaN(d.tokenTotal)) {
    return null;
  }
  return `${(d.tokenTotal / 1000).toFixed(1)}k tok`;
}

export type CommandBarProps = {
  selection: AgentUnitNodeData | null;
  /** Pending approval for the selected agent only; drives inline alert row. */
  selectionApproval: ApprovalRequest | null;
  /** True when selection matches the global Approve/Enter/Backspace target. */
  selectionIsCommandTarget: boolean;
  onApprove: () => void;
  onReject: () => void;
  /** Fit map on the selected node (island strip covers Changes / Agent / Log / thread dock). */
  onFocusMap: () => void;
  /** Open Agent panel if needed and focus the composer (same as N when a map agent is selected). */
  onFocusComposer: () => void;
  /** Compact one-line preview of the current turn diff from the app server. */
  turnDiffPreview?: string | null;
  /**
   * When the Agent thread dock is open, the map bar is secondary — thinner readout, hide turn diff
   * preview so the dock owns the full session.
   */
  mapReadoutOnly?: boolean;
};

export function CommandBar({
  selection,
  selectionApproval,
  selectionIsCommandTarget,
  onApprove,
  onReject,
  onFocusMap,
  onFocusComposer,
  turnDiffPreview = null,
  mapReadoutOnly = false,
}: CommandBarProps) {
  const showInlineApproval =
    selection != null && selectionApproval != null && selectionIsCommandTarget;
  const showNormalRow = selection != null && !showInlineApproval;
  const isMac = isMacPlatform();
  const kbdN = isMac ? "⌘N" : "Ctrl+N";

  if (!showNormalRow && !showInlineApproval) {
    return null;
  }

  const tokenHud = selection != null ? tokenUsageLabel(selection) : null;

  return (
    <div
      className={
        "cc-command-bar" + (mapReadoutOnly ? " cc-command-bar--map-readout-only" : "")
      }
      data-testid="cc-command-bar"
      data-cc-onboarding="command-bar"
      data-tauri-drag-region="false"
      role="toolbar"
      aria-label="Selected agent"
    >
      {showNormalRow && selection != null ? (
        <div className="cc-command-bar__row cc-command-bar__row--identity">
          <div
            className="cc-command-bar__readout"
            data-testid="cc-command-bar-readout"
            data-cc-onboarding="command-bar-readout"
          >
            <div className="cc-command-bar__context">
              <div className="cc-command-bar__identity-head">
                <span className="cc-command-bar__name">{selection.name}</span>
                <div className="cc-command-bar__subline">
                  <DeckIslandThreadStatus
                    data={selection}
                    className="cc-command-bar__thread-status"
                  />
                  {tokenHud ? (
                    <span className="cc-command-bar__meta cc-command-bar__meta--tokens">{tokenHud}</span>
                  ) : null}
                </div>
              </div>
              {!mapReadoutOnly && turnDiffPreview ? (
                <p
                  className="cc-command-bar__diff-preview"
                  title={turnDiffPreview}
                  aria-label="Turn diff preview"
                >
                  {turnDiffPreview.includes("\n")
                    ? `${turnDiffPreview.split("\n")[0].trim()}…`
                    : turnDiffPreview.length > 96
                      ? `${turnDiffPreview.slice(0, 96)}…`
                      : turnDiffPreview}
                </p>
              ) : null}
            </div>
          </div>
          <div className="cc-command-bar__actions cc-command-bar__actions--lone">
            <button
              type="button"
              className="cc-cmd-btn cc-cmd-btn--sentence"
              onClick={onFocusMap}
              title="Frame this agent on the map"
              aria-label="Frame this agent on the map"
            >
              Focus
            </button>
            <button
              type="button"
              className="cc-cmd-btn cc-cmd-btn--sentence"
              onClick={onFocusComposer}
              title={`Open Agent panel and focus composer (${kbdN})`}
              aria-label={`Open Agent panel and focus composer, shortcut ${kbdN}`}
            >
              Compose <kbd className="cc-kbd">{kbdN}</kbd>
            </button>
          </div>
        </div>
      ) : null}

      {showInlineApproval ? (
        <div className="cc-command-bar__row cc-command-bar__row--alert">
          <div
            className="cc-command-bar__readout"
            data-testid="cc-command-bar-readout"
            data-cc-onboarding="command-bar-readout"
          >
            <div className="cc-command-bar__context">
              <span className="cc-command-bar__warn" aria-hidden>
                ⚠
              </span>
              <span className="cc-command-bar__name">{selection.name}</span>
              <DeckIslandThreadStatus
                data={selection}
                className="cc-command-bar__thread-status"
              />
              <span className="cc-command-bar__meta cc-command-bar__meta--prompt">approve?</span>
            </div>
          </div>
          <div className="cc-command-bar__actions">
            <button type="button" className="cc-cmd-btn cc-cmd-btn--primary" onClick={onApprove}>
              Approve <kbd className="cc-kbd">Enter</kbd>
            </button>
            <button type="button" className="cc-cmd-btn cc-cmd-btn--danger" onClick={onReject}>
              Reject <kbd className="cc-kbd">⌫</kbd>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
