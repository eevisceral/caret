/**
 * The goal banner: a compact always-visible strip for active goals
 * (endowed progress: it renders from what already exists, never 0%).
 * Loaded once on mount and refreshed by real events through the feedback
 * bus (event-driven HUD, never timers), debounced so a burst of events
 * costs one reload.
 */

import { getStrategySnapshot, type StrategySnapshot } from "@services/tauri/cursorIpc";
import { useFeedbackReloaded } from "./useFeedbackReloaded";

export function useGoalBanner(enabled: boolean): StrategySnapshot | null {
  return useFeedbackReloaded(enabled, getStrategySnapshot, "medium");
}
