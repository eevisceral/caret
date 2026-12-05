/**
 * The screen stack (game-ui-ux discipline): overlays push and pop; the top
 * screen owns input and focus, pop restores focus to the opener. Replaces
 * independent booleans that break on the third overlay.
 *
 * Panels opt in by rendering through `ScreenHost`/`useScreenStack` — the
 * host keeps only the top overlay interactive (inert background) and moves
 * focus to the panel's default control on open.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export type ScreenId =
  | "board"
  | "cloud"
  | "strategy"
  | "assignments"
  | "team-service"
  | "about";

export function useScreenStack(): {
  top: ScreenId | null;
  stack: ScreenId[];
  push: (id: ScreenId) => void;
  pop: () => void;
  close: (id: ScreenId) => void;
  isOpen: (id: ScreenId) => boolean;
  isTop: (id: ScreenId) => boolean;
} {
  const [stack, setStack] = useState<ScreenId[]>([]);
  const openerRef = useRef<HTMLElement | null>(null);

  const push = useCallback((id: ScreenId) => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStack((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const close = useCallback((id: ScreenId) => {
    setStack((prev) => {
      const next = prev.filter((entry) => entry !== id);
      if (next.length < prev.length) {
        // Restore focus to the opener, or the screen below, after render.
        window.setTimeout(() => {
          const below = next.at(-1);
          if (below) {
            const panel = document.querySelector<HTMLElement>(
              `[data-screen="${below}"]`,
            );
            panel?.focus();
          } else if (openerRef.current?.isConnected) {
            openerRef.current.focus();
            openerRef.current = null;
          }
        }, 0);
      }
      return next;
    });
  }, []);

  const pop = useCallback(() => {
    setStack((prev) => {
      const top = prev.at(-1);
      if (top) {
        window.setTimeout(() => close(top), 0);
      }
      return prev;
    });
  }, [close]);

  const isOpen = useCallback(
    (id: ScreenId) => stack.includes(id),
    [stack],
  );

  useEffect(() => {
    if (stack.length === 0) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        pop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stack, pop]);

  const isTop = useCallback((id: ScreenId) => stack.at(-1) === id, [stack]);

  return {
    top: stack.at(-1) ?? null,
    stack,
    push,
    pop,
    close,
    isOpen,
    isTop,
  };
}

/** Derive which overlays render, in stack order (pure; unit-tested). */
export function visibleScreens(stack: ScreenId[]): ScreenId[] {
  return stack;
}

/** Whether a screen is the top of the stack (owns input). */
export function isTopScreen(stack: ScreenId[], id: ScreenId): boolean {
  return stack.at(-1) === id;
}
