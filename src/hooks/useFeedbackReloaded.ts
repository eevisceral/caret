/**
 * Loads state and refreshes it from real events through the feedback bus
 * (event-driven HUD, game-ui-ux rule: never poll). Debounced so a burst of
 * events costs one reload.
 */

import { useCallback, useEffect, useState } from "react";
import { subscribeFeedback } from "../components/command-center/feedback/feedbackBus";

const TIER_ORDER: Record<"small" | "medium" | "large", number> = {
  small: 0,
  medium: 1,
  large: 2,
};

export function useFeedbackReloaded<T>(
  enabled: boolean,
  loader: () => Promise<T | null>,
  minimumTier: "small" | "medium" | "large" = "medium",
): T | null {
  const [value, setValue] = useState<T | null>(null);
  const [, setTimer] = useState<number | null>(null);

  const reload = useCallback(() => {
    void loader()
      .then((next) => setValue(next))
      .catch(() => setValue(null));
  }, [loader]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    reload();
    return subscribeFeedback((payload) => {
      if (TIER_ORDER[payload.tier] < TIER_ORDER[minimumTier]) {
        return;
      }
      setTimer((previous) => {
        if (previous !== null) {
          window.clearTimeout(previous);
        }
        const timer = window.setTimeout(() => {
          setTimer(null);
          reload();
        }, 900);
        return timer;
      });
    });
  }, [enabled, reload, minimumTier]);

  return value;
}
