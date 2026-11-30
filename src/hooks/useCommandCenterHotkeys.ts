import { useEffect, useRef } from "react";

export function isCommandCenterHotkeySuppressedTarget(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) {
    return false;
  }
  if (el.closest("[data-caret-debug-terminal]")) {
    return true;
  }
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * For ⌥⌘/Alt+Ctrl chords that should still run from the in-app debug terminal (e.g. Log ↔
 * Terminal) while staying suppressed in composer fields.
 */
export function isAltMetaCommandHotkeySuppressedTarget(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) {
    return false;
  }
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * True when the event target is inside the **map stage** (`.cc-map-stage`: flow canvas, island
 * chrome). False for Changes, Agents rail, and other deck rails so e.g. **⌘⇧W** (remove
 * workspace) and plain **⌘W** (system window close) are not conflated with those surfaces.
 */
export function isCommandCenterMapStageFocusTarget(el: EventTarget | null): boolean {
  if (!el || !(el instanceof Element)) {
    return false;
  }
  return el.closest(".cc-map-stage") != null;
}

export type CommandCenterHotkeyHandlers = {
  enabled: boolean;
  /** When omitted, `⌘/Ctrl+G` is not handled here (e.g. parent owns global map toggle). */
  onToggleMap?: () => void;
  /** **⌘/Ctrl+F** — fit the map to show all workspaces (same as the map **Fit view** control). */
  onFitView: () => void;
  /** **⌘/Ctrl+ Plus** (also **=** / numpad **+**) — zoom in (map controls). */
  onZoomIn?: () => void;
  /** **⌘/Ctrl+ Minus** (numpad **−**) — zoom out (map controls). */
  onZoomOut?: () => void;
  onResetLayout: () => void;
  onClearSelection: () => void;
  onOpenChat: () => void;
  /** ⌘/Ctrl+D toggles Changes. */
  onOpenDiff: () => void;
  /**
   * When set, **⌘/Ctrl+/** (main `/` and numpad **÷**) cycles the focused workspace (next in map
   * order) and frames its zone. Avoids **⌘W**, which closes the window on macOS.
   */
  onCycleWorkspace?: () => void;
  /** When set, **⌘/Ctrl+←** moves to the previous workspace in map order. */
  onPreviousWorkspace?: () => void;
  /** When set, **⌘/Ctrl+→** moves to the next workspace in map order. */
  onNextWorkspace?: () => void;
  /**
   * When set, **⌘⇧W / Ctrl+Shift+W** removes the currently focused workspace (same as map “remove
   * project”) when the map stage is focused. Omitted when there is no active workspace.
   */
  onCloseActiveWorkspace?: () => void;
  /** When set, **⌘/Ctrl+N** spawns a new agent or focuses the composer (same as the map command bar). */
  onNewThreadInActive?: () => void;
  /**
   * When set, **⌥⌘/Alt+Ctrl+D** cycles Changes Diff ↔ Commits (while Changes is open).
   * Uses `event.code` so Option on macOS does not alter `key` away from `d`/`l`.
   */
  onCycleTreePanelTabs?: () => void;
  /** When set, ⌘/Ctrl+L toggles Triage. */
  onToggleThreadList?: () => void;
  /** When set, ⌥⌘/Alt+Ctrl+L cycles Active · Waiting · Done (while Triage is open). */
  onCycleThreadTriageFilter?: () => void;
  onApprove: () => void;
  onReject: () => void;
  /** When set, **⌘/Ctrl+J** jumps focus to the agent that has the queue approval. */
  onJumpToCommandTarget?: () => void;
  /** **⌘/Ctrl+1** … **⌘/Ctrl+9** jump to the Nth workspace in map order. */
  onJumpWorkspace: (index: number) => void;
  /** ⌘K / Ctrl+K toggles the command palette; runs even when focus is in inputs. */
  onToggleCommandPalette?: () => void;
  /** When true, deck single-key shortcuts are ignored (palette owns focus). */
  isCommandPaletteOpen?: () => boolean;
  /** When Escape fires: if this returns true, skip clear-selection. (e.g. close palette, debug, menus.) */
  onEscapePriority?: () => boolean;
};

export function useCommandCenterHotkeys(h: CommandCenterHotkeyHandlers): void {
  const ref = useRef(h);
  ref.current = h;

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const cur = ref.current;
      if (!cur.enabled) {
        return;
      }
      if (ev.repeat) {
        return;
      }

      const keyLower = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if ((ev.metaKey || ev.ctrlKey) && keyLower === "k" && cur.onToggleCommandPalette) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onToggleCommandPalette();
        return;
      }

      if (cur.isCommandPaletteOpen?.()) {
        return;
      }

      if (isCommandCenterHotkeySuppressedTarget(ev.target)) {
        return;
      }

      const key = keyLower;
      const mod = ev.metaKey || ev.ctrlKey;
      const alt = ev.altKey;
      /** Option+letter on macOS often changes `key`; match physical keys for modifier chords. */
      const isCodeOrKey = (code: string, ch: string) => ev.code === code || (ev.code === "" && key === ch);

      if (mod && !alt) {
        const keyIsMinus =
          key === "-" ||
          ev.key === "−" ||
          ev.code === "Minus" ||
          ev.code === "NumpadSubtract";
        const keyIsZoomIn =
          key === "=" ||
          key === "+" ||
          ev.code === "Equal" ||
          ev.code === "NumpadAdd";
        if (keyIsMinus && cur.onZoomOut) {
          ev.preventDefault();
          ev.stopPropagation();
          cur.onZoomOut();
          return;
        }
        if (keyIsZoomIn && cur.onZoomIn) {
          ev.preventDefault();
          ev.stopPropagation();
          cur.onZoomIn();
          return;
        }
      }

      if (key === "g" && mod && !alt && cur.onToggleMap) {
        ev.preventDefault();
        cur.onToggleMap();
        return;
      }
      if (key === "f" && mod && !alt) {
        ev.preventDefault();
        cur.onFitView();
        return;
      }
      if (key === "r" && mod && !alt) {
        ev.preventDefault();
        cur.onResetLayout();
        return;
      }
      if (key === "Escape") {
        if (cur.onEscapePriority?.()) {
          return;
        }
        cur.onClearSelection();
        return;
      }
      if (key === "o" && mod && !alt) {
        ev.preventDefault();
        cur.onOpenChat();
        return;
      }
      if (isCodeOrKey("KeyD", "d") && mod && alt && cur.onCycleTreePanelTabs) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onCycleTreePanelTabs();
        return;
      }
      if (isCodeOrKey("KeyD", "d") && mod && !alt) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onOpenDiff();
        return;
      }
      if (mod && !alt && !ev.shiftKey && (ev.code === "Slash" || ev.code === "NumpadDivide") && cur.onCycleWorkspace) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onCycleWorkspace();
        return;
      }
      if (isCodeOrKey("KeyW", "w") && mod && !alt && ev.shiftKey && cur.onCloseActiveWorkspace) {
        if (isCommandCenterMapStageFocusTarget(ev.target)) {
          ev.preventDefault();
          ev.stopPropagation();
          cur.onCloseActiveWorkspace();
        }
        return;
      }
      if (mod && !alt && !ev.shiftKey) {
        if (ev.code === "ArrowLeft" && cur.onPreviousWorkspace) {
          ev.preventDefault();
          ev.stopPropagation();
          cur.onPreviousWorkspace();
          return;
        }
        if (ev.code === "ArrowRight" && cur.onNextWorkspace) {
          ev.preventDefault();
          ev.stopPropagation();
          cur.onNextWorkspace();
          return;
        }
      }
      if (key === "n" && mod && !alt && cur.onNewThreadInActive) {
        ev.preventDefault();
        cur.onNewThreadInActive();
        return;
      }
      if (isCodeOrKey("KeyL", "l") && mod && alt && cur.onCycleThreadTriageFilter) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onCycleThreadTriageFilter();
        return;
      }
      if (isCodeOrKey("KeyL", "l") && mod && !alt && cur.onToggleThreadList) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.onToggleThreadList();
        return;
      }
      if (key === "j" && mod && !alt && cur.onJumpToCommandTarget) {
        ev.preventDefault();
        cur.onJumpToCommandTarget();
        return;
      }
      if (key === "Enter") {
        ev.preventDefault();
        cur.onApprove();
        return;
      }
      if (key === "Backspace") {
        ev.preventDefault();
        cur.onReject();
        return;
      }
      if (mod && !alt && /^[1-9]$/.test(ev.key)) {
        ev.preventDefault();
        cur.onJumpWorkspace(Number.parseInt(ev.key, 10) - 1);
      }
    };

    /* Capture: run before React Flow / pane handlers that stopPropagation on bubble. */
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [h.enabled]);
}
