/**
 * The feedback bus: one tiny emitter the whole app shares. UI subscribes and
 * renders; emitters are action results (decision buttons), app-server
 * events, and scheduler ticks. Pure functions stay in feedbackTiers.ts.
 *
 * The strength lives on the bus so any emitter can fire without threading
 * settings through props; the App layer keeps it current.
 */

import type { FeedbackEvent, FeedbackStrength, FeedbackTier } from "./feedbackTiers";

export type FeedbackPayload = {
  id: number;
  tier: FeedbackTier;
  event: FeedbackEvent;
};

type Listener = (payload: FeedbackPayload) => void;

let nextId = 1;
const listeners = new Set<Listener>();
let strength: FeedbackStrength = "full";

export function setFeedbackStrength(next: FeedbackStrength): void {
  strength = next;
}

export function currentFeedbackStrength(): FeedbackStrength {
  return strength;
}

export function subscribeFeedback(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitFeedback(tier: FeedbackTier, event: FeedbackEvent): void {
  if (strength === "off") {
    return;
  }
  const payload: FeedbackPayload = { id: nextId++, tier, event };
  for (const listener of listeners) {
    listener(payload);
  }
}

/** Test helper: clears all listeners between tests. */
export function resetFeedbackBus(): void {
  listeners.clear();
}
