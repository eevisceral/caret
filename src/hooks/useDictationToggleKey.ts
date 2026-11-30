import { useEffect, useRef } from "react";

import type { DictationSessionState } from "../types";

const THREAD_DOCK = ".cc-thread-dock";

function isTargetInThreadDock(target: EventTarget | null): boolean {
  if (typeof document === "undefined" || !target || !(target instanceof Node)) {
    return false;
  }
  return document.querySelector(THREAD_DOCK)?.contains(target) ?? false;
}

/**
 * **Control+Option+Space** (macOS) / **Ctrl+Alt+Space** (other), or the same modifiers + **;**
 * (`Semicolon`). **Semicolon** is a reliable fallback: macOS often reserves **⌃⌥Space** for
 * *Input Sources* (“Select previous input source”), so the webview may never see Space.
 * No **⌘** / **Shift** — avoids 1Password **⌘\\** and other single-modifier shortcuts. Not configurable.
 */
function chordIsDown(ev: KeyboardEvent): boolean {
  const isSpaceKey = ev.code === "Space" || ev.key === " " || ev.key === "Space";
  const isSemicolonKey = ev.code === "Semicolon";
  if (!isSpaceKey && !isSemicolonKey) {
    return false;
  }
  if (!ev.ctrlKey || !ev.altKey) {
    return false;
  }
  if (ev.metaKey || ev.shiftKey) {
    return false;
  }
  return true;
}

type UseDictationToggleKeyOptions = {
  when: boolean;
  sessionState: DictationSessionState;
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
};

/**
 * **⌃⌥Space** or **⌃⌥;** (Control+Option+Space / Semicolon) on macOS, **Ctrl+Alt+** same keys elsewhere.
 * Toggles when focus is in **`.cc-thread-dock`**. **Escape** cancels while **listening** (anywhere).
 */
export function useDictationToggleKey({
  when,
  sessionState,
  onStart,
  onStop,
  onCancel,
}: UseDictationToggleKeyOptions): void {
  const onStartRef = useRef(onStart);
  const onStopRef = useRef(onStop);
  const onCancelRef = useRef(onCancel);
  onStartRef.current = onStart;
  onStopRef.current = onStop;
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!when) {
      return;
    }

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && sessionState === "listening") {
        ev.preventDefault();
        ev.stopPropagation();
        void onCancelRef.current();
        return;
      }
      if (ev.repeat) {
        return;
      }
      if (!chordIsDown(ev)) {
        return;
      }
      if (sessionState === "processing") {
        return;
      }
      if (!isTargetInThreadDock(ev.target)) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      if (sessionState === "idle") {
        void onStartRef.current();
      } else if (sessionState === "listening") {
        void onStopRef.current();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [when, sessionState]);
}
