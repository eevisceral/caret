import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import type { TerminalDataEvent, TerminalSessionEvent } from "../types";

type UseTerminalTauriEventsOptions = {
  /** When false, do not attach listeners. */
  enabled: boolean;
  onData: (event: TerminalDataEvent) => void;
  onSession: (event: TerminalSessionEvent) => void;
};

/**
 * Forwards `terminal_data` and `terminal_session` from the Tauri layer (PTY output / shell exit).
 */
export function useTerminalTauriEvents({
  enabled,
  onData,
  onSession,
}: UseTerminalTauriEventsOptions): void {
  const onDataRef = useRef(onData);
  const onSessionRef = useRef(onSession);
  onDataRef.current = onData;
  onSessionRef.current = onSession;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let unlistenData: (() => void) | undefined;
    let unlistenSession: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      unlistenData = await listen<TerminalDataEvent>("terminal_data", (ev) => {
        onDataRef.current(ev.payload);
      });
      if (cancelled) {
        unlistenData();
        return;
      }
      unlistenSession = await listen<TerminalSessionEvent>("terminal_session", (ev) => {
        onSessionRef.current(ev.payload);
      });
    })();
    return () => {
      cancelled = true;
      unlistenData?.();
      unlistenSession?.();
    };
  }, [enabled]);
}
