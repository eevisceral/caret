import type { StrategySnapshot } from "@services/tauri/cursorIpc";

/**
 * The goal banner: a compact always-visible strip for active goals
 * (endowed progress: it renders from what already exists, never 0%).
 * Pure derivation so tests assert the copy without a DOM.
 */

export type GoalBannerView = {
  goalsShown: number;
  label: string;
  stuck: number;
};

export function deriveGoalBanner(snapshot: StrategySnapshot | null): GoalBannerView | null {
  if (!snapshot || snapshot.goals.length === 0) {
    return null;
  }
  const active = snapshot.goals.filter((view) => view.goal.status === "active");
  const stuck = active.reduce((count, view) => count + view.stuck.length, 0);
  if (active.length === 0) {
    const completed = snapshot.goals.length;
    return {
      goalsShown: completed,
      stuck: 0,
      label:
        completed === 1
          ? "1 goal completed — set the next one"
          : `${completed} goals completed — set the next one`,
    };
  }
  const parts: string[] = [];
  for (const view of active.slice(0, 2)) {
    parts.push(`${view.goal.title} · ${view.shipped}/${view.goal.minAccepted}`);
  }
  if (active.length > 2) {
    parts.push(`+${active.length - 2} more`);
  }
  const label = parts.join(" · ");
  return {
    goalsShown: active.length,
    stuck,
    label: stuck > 0 ? `${label} · ${stuck} stuck` : label,
  };
}
