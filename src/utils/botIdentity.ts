/**
 * Bot identity: assignments are persistent agents (Level 6), so they get a
 * stable name derived from the same deterministic pirate-naming system the
 * map uses. The name is a presentation concern only — the store keeps its
 * own user-facing `name` untouched.
 */

import type { Assignment } from "@services/tauri/cursorIpc";
import { pirateAgentFallbackLabel } from "./pirateAgentIdentity";

export type BotIdentity = {
  /** Stable display name, e.g. "Boatswain Ada". */
  name: string;
  assignmentId: string;
};

export function botIdentityFor(assignment: Assignment, workspaceName: string): BotIdentity {
  const name = pirateAgentFallbackLabel({
    threadId: assignment.id,
    workspaceId: assignment.workspaceId,
    workspaceName,
  });
  return { name, assignmentId: assignment.id };
}

/** Notification copy for an escalation: names the bot, states the evidence. */
export function escalationNotification(botName: string, assignmentName: string, exhaustedCount: number): {
  title: string;
  body: string;
} {
  return {
    title: `${botName} needs a decision`,
    body: `${assignmentName}: ${exhaustedCount} dispatch${exhaustedCount === 1 ? "" : "es"} exhausted their retries. Open Caret to resume, raise the retry bound, or retire the standing order.`,
  };
}
