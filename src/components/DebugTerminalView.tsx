import { Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTerminalTauriEvents } from "../hooks/useTerminalTauriEvents";
import { isMobileRuntime } from "../services/tauri";
import type { TerminalDataEvent, TerminalSessionEvent } from "../types";
import { CaretDotLoader } from "./CaretDotLoader";
import { TerminalXtermView } from "./TerminalXtermView";

type DebugTerminalViewProps = {
  activeWorkspaceId: string | null;
  /** False when the debug panel is showing the Log view (PTY strip is `display: none`). */
  terminalViewVisible: boolean;
};

/** Stable row id for IPC; `sessionRev` bumps to remount xterm + PTY without changing the tab slot. */
type Tab = { id: string; sessionRev: number };

type TerminalSessionUi = { tabs: Tab[]; activeId: string | null };

function newTabId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `term-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
  );
}

function createInitialSessionState(activeWorkspaceId: string | null): TerminalSessionUi {
  if (!activeWorkspaceId) {
    return { tabs: [], activeId: null };
  }
  const id = newTabId();
  return { tabs: [{ id, sessionRev: 0 }], activeId: id };
}

function TabCloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={10}
      height={10}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function TabAddIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={11}
      height={11}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function DebugTerminalView({
  activeWorkspaceId,
  terminalViewVisible,
}: DebugTerminalViewProps) {
  const [ui, setUi] = useState<TerminalSessionUi>(() => createInitialSessionState(activeWorkspaceId));
  const [mobileRuntime, setMobileRuntime] = useState<boolean | null>(null);
  const termsRef = useRef<Map<string, Terminal>>(new Map());

  useEffect(() => {
    let cancelled = false;
    void isMobileRuntime()
      .then((m) => {
        if (!cancelled) {
          setMobileRuntime(m);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMobileRuntime(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const register = useCallback((id: string, term: Terminal | null) => {
    if (term) {
      termsRef.current.set(id, term);
    } else {
      termsRef.current.delete(id);
    }
  }, []);

  const onData = useCallback(
    (ev: TerminalDataEvent) => {
      if (activeWorkspaceId && ev.workspaceId !== activeWorkspaceId) {
        return;
      }
      const t = termsRef.current.get(ev.terminalId);
      if (t) {
        t.write(ev.data);
      }
    },
    [activeWorkspaceId],
  );

  const onSession = useCallback(
    (ev: TerminalSessionEvent) => {
      if (activeWorkspaceId && ev.workspaceId !== activeWorkspaceId) {
        return;
      }
      setUi((prev) => {
        const idx = prev.tabs.findIndex((x) => x.id === ev.terminalId);
        if (idx < 0) {
          return prev;
        }
        if (prev.tabs.length === 1) {
          const t = prev.tabs[0]!;
          return {
            tabs: [{ id: t.id, sessionRev: t.sessionRev + 1 }],
            activeId: t.id,
          };
        }
        const tabs = prev.tabs.filter((x) => x.id !== ev.terminalId);
        const nextActive =
          prev.activeId && tabs.some((x) => x.id === prev.activeId)
            ? prev.activeId
            : tabs[0]!.id;
        return { tabs, activeId: nextActive };
      });
    },
    [activeWorkspaceId],
  );

  const eventsEnabled = activeWorkspaceId != null && ui.tabs.length > 0;
  useTerminalTauriEvents({ enabled: eventsEnabled, onData, onSession });

  useEffect(() => {
    if (ui.tabs.length === 0) {
      if (ui.activeId !== null) {
        setUi((s) => ({ ...s, activeId: null }));
      }
      return;
    }
    if (!ui.activeId || !ui.tabs.some((t) => t.id === ui.activeId)) {
      setUi((s) => ({ ...s, activeId: s.tabs[0]!.id }));
    }
  }, [ui.tabs, ui.activeId]);

  const addTab = useCallback(() => {
    if (!activeWorkspaceId) {
      return;
    }
    const id = newTabId();
    setUi((prev) => ({
      tabs: [...prev.tabs, { id, sessionRev: 0 }],
      activeId: id,
    }));
  }, [activeWorkspaceId]);

  const closeTab = useCallback(
    (id: string) => {
      if (!activeWorkspaceId) {
        return;
      }
      termsRef.current.delete(id);
      setUi((prev) => {
        if (prev.tabs.length === 1 && prev.tabs[0]!.id === id) {
          const t = prev.tabs[0]!;
          return {
            tabs: [{ id: t.id, sessionRev: t.sessionRev + 1 }],
            activeId: t.id,
          };
        }
        const next = prev.tabs.filter((t) => t.id !== id);
        if (next.length === 0) {
          return { tabs: [], activeId: null };
        }
        return {
          tabs: next,
          activeId: prev.activeId && next.some((t) => t.id === prev.activeId) ? prev.activeId : next[0]!.id,
        };
      });
    },
    [activeWorkspaceId],
  );

  if (!activeWorkspaceId) {
    return (
      <div className="debug-terminal-view debug-terminal-view--needs-workspace">
        <p className="debug-terminal-view__empty-hint">
          Select a workspace on the map to use the terminal.
        </p>
      </div>
    );
  }

  if (mobileRuntime === null) {
    return (
      <div className="debug-terminal-view debug-terminal-view--needs-workspace" aria-busy="true">
        <div className="debug-terminal-view__loader">
          <CaretDotLoader
            layout="block"
            size="md"
            label="Loading terminal"
            className="caret-dot-loader--hero"
          />
        </div>
      </div>
    );
  }

  if (mobileRuntime) {
    return (
      <div className="debug-terminal-view debug-terminal-view--needs-workspace">
        <p className="debug-terminal-view__empty-hint">
          Terminal is not available in this build.
        </p>
      </div>
    );
  }

  return (
    <div className="debug-terminal-view">
      <div className="terminal-header" role="tablist" aria-label="Terminal sessions">
        <div className="terminal-tabs">
          {ui.tabs.map((t, tabIndex) => {
            const label = `Shell ${tabIndex + 1}`;
            return (
            <div
              key={t.id}
              className={`terminal-tab${t.id === ui.activeId ? " active" : ""}`}
              role="presentation"
            >
              <button
                type="button"
                className="terminal-tab-select"
                onClick={() => setUi((p) => ({ ...p, activeId: t.id }))}
                role="tab"
                aria-selected={t.id === ui.activeId}
              >
                <span className="terminal-tab-label">{label}</span>
              </button>
              <button
                type="button"
                className="terminal-tab-close"
                onClick={() => closeTab(t.id)}
                title={ui.tabs.length === 1 ? "Kill shell" : "Close tab"}
                aria-label={
                  ui.tabs.length === 1 ? `Kill shell (${label})` : `Close ${label}`
                }
              >
                <TabCloseIcon />
              </button>
            </div>
            );
          })}
          <button
            type="button"
            className="terminal-tab-add"
            onClick={addTab}
            title="New terminal tab"
            aria-label="New terminal tab"
          >
            <TabAddIcon />
          </button>
        </div>
      </div>
      <div className="terminal-body">
        {ui.tabs.map((t) => (
          <div
            key={t.id}
            className={`terminal-body-pane${
              t.id === ui.activeId ? " terminal-body-pane--active" : ""
            }`}
          >
            <TerminalXtermView
              key={`${t.id}:${t.sessionRev}`}
              workspaceId={activeWorkspaceId}
              terminalId={t.id}
              isActive={t.id === ui.activeId}
              panelVisible={terminalViewVisible}
              onRegister={register}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
