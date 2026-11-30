import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import type { DictationEvent } from "../types";

type UseDictationTauriEventsOptions = {
  /** When false, do not attach a listener. */
  enabled: boolean;
  onEvent: (event: DictationEvent) => void;
};

/**
 * Forwards the **`dictation`** Tauri event (local Parakeet ONNX path in `src-tauri/src/dictation/`).
 */
export function useDictationTauriEvents({
  enabled,
  onEvent,
}: UseDictationTauriEventsOptions): void {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        unlisten = await listen<DictationEvent>("dictation", (ev) => {
          onEventRef.current(ev.payload);
        });
      } catch {
        // Not running under Tauri or the event bridge is unavailable.
        return;
      }
      if (cancelled) {
        unlisten();
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [enabled]);
}
