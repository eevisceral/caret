/**
 * Feedback tiers: the coded pricing of importance (game-loop-roadmap §6C).
 *
 * Every event maps to one of three tiers; each tier declares a bundle of
 * channels. The table is the single source of truth so routine actions can
 * never over-juice and rare wins always land. No screen shake: this is a
 * supervisory product, not an action game (shake stays available as a
 * deliberate extension of "large", default off).
 */

import type { OutcomeEvent, SchedulerTickOutcome } from "@services/tauri/cursorIpc";

export type FeedbackTier = "small" | "medium" | "large";

/** The user-facing strength setting; "off" produces a fully static UI. */
export type FeedbackStrength = "full" | "reduced" | "off";

/** What an event looks like to the feedback bus (kind + optional label). */
export type FeedbackEvent = {
  kind: string;
  /** Human label for pops and toasts, e.g. the bot name or goal title. */
  label?: string;
  /** Thread id, so effects anchor to the right island. */
  threadId?: string;
  workspaceId?: string;
};

/**
 * Outcome kinds → tier. Mirrors the Rust `OutcomeKind::tier()` table; the
 * two must stay in sync (a test asserts the shape of this table).
 */
const KIND_TIERS: Record<string, FeedbackTier> = {
  run_finished: "small",
  run_unknown: "small",
  candidate_recorded: "small",
  assignment_dispatched: "small",
  assignment_resolved: "small",
  run_failed: "medium",
  candidate_declined: "medium",
  checks_green: "medium",
  checks_red: "medium",
  candidate_accepted: "large",
  assignment_escalated: "large",
  goal_completed: "large",
};

/** App-server thread events that carry feedback-worthy news. */
export function tierForThreadEvent(method: string, outcome?: string): FeedbackTier | null {
  if (method === "turn-completed") {
    if (outcome === "finished") return KIND_TIERS.run_finished;
    if (outcome === "error" || outcome === "cancelled") return KIND_TIERS.run_failed;
    return KIND_TIERS.run_unknown;
  }
  return null;
}

export function tierForOutcomeKind(kind: string): FeedbackTier | null {
  return KIND_TIERS[kind] ?? null;
}

/** One declarative bundle per tier. Channels are cheap to add once, here. */
export type FeedbackBundle = {
  /** Eased status pop on the agent figure (CSS class key). */
  figurePop: boolean;
  /** One-shot island pulse (CSS class key). */
  islandPulse: "none" | "attention" | "reward";
  /** Show a toast; large always toasts, medium only when it needs the player. */
  toast: boolean;
  /** A "+1 shipped"-style number pop over the island. */
  numberPop: string | null;
  /** The label used for aria-live announcements (always set for medium+). */
  announcement: string | null;
};

export function bundleFor(tier: FeedbackTier, event: FeedbackEvent): FeedbackBundle {
  const label = event.label ?? event.kind;
  switch (tier) {
    case "small":
      return {
        figurePop: true,
        islandPulse: "none",
        toast: false,
        numberPop: null,
        announcement: null,
      };
    case "medium":
      return {
        figurePop: true,
        islandPulse: "attention",
        toast: true,
        numberPop: null,
        announcement: label,
      };
    case "large":
      return {
        figurePop: true,
        islandPulse: "reward",
        toast: true,
        numberPop: event.kind === "candidate_accepted" ? "+1 shipped" : null,
        announcement: label,
      };
  }
}

/**
 * Scheduler tick outcomes → feedback events. Dispatches/resolutions are
 * small; an escalation is large and always names the bot.
 */
export function feedbackEventsFromTick(
  assignmentName: string,
  outcome: SchedulerTickOutcome,
): FeedbackEvent[] {
  const events: FeedbackEvent[] = [];
  for (const _dispatched of outcome.dispatched) {
    events.push({
      kind: "assignment_dispatched",
      label: `${assignmentName} dispatched a repair run`,
    });
  }
  for (const resolved of outcome.resolved) {
    events.push({
      kind: "assignment_resolved",
      label: resolved.succeeded
        ? `${assignmentName} finished a repair run`
        : `${assignmentName}'s repair run failed`,
    });
  }
  if (outcome.exhausted.length > 0) {
    events.push({
      kind: "assignment_escalated",
      label: `${assignmentName} escalated and needs a decision`,
    });
  }
  return events;
}

/** Outcome-ledger events (from the strategy snapshot) → feedback events. */
export function feedbackEventsFromOutcome(event: OutcomeEvent): FeedbackEvent | null {
  const tier = tierForOutcomeKind(event.kind);
  if (!tier || tier === "small") return null;
  return {
    kind: event.kind,
    label: event.note ?? event.kind,
    threadId: event.threadId ?? undefined,
    workspaceId: event.workspaceId,
  };
}
