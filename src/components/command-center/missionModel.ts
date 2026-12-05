/**
 * The mission strip: the tutorial level as a state-driven checklist
 * (game-loop-roadmap §6F). Each step completes on a *real* state change,
 * never a timer; steps are JIT — only the current one explains itself.
 * The goal is a first verified result within 30 minutes.
 */

import type { Assignment } from "@services/tauri/cursorIpc";
import type { StrategySnapshot } from "@services/tauri/cursorIpc";
import type { WorkItemDetails } from "@services/tauri/cursorIpc";

export type MissionInput = {
  workspaceCount: number;
  threadCount: number;
  workItems: WorkItemDetails[];
  hasDecision: boolean;
  snapshot: StrategySnapshot | null;
  assignments: Assignment[];
  /** The tutorial can be dismissed forever; reopening is explicit. */
  dismissed: boolean;
};

export type MissionStep = {
  id: string;
  done: boolean;
  /** Optional steps never gate the mission's completion. */
  required: boolean;
  /** Why/so-what/who-cares: what the step unlocks. */
  title: string;
  detail: string;
};

export type MissionView = {
  visible: boolean;
  current: MissionStep | null;
  next: MissionStep | null;
  completedCount: number;
  total: number;
  finished: boolean;
};

export function deriveMission(input: MissionInput): MissionView {
  const goalCompleted =
    input.snapshot?.progression.evidence["goals_completed"] ?? 0;
  const assignmentResumed =
    input.assignments.length > 0 && input.assignments.every((a) => !a.escalated);
  const goalsWithEvidence = input.snapshot?.goals.some((view) => view.linkedWorkItems > 0) ?? false;
  const steps: MissionStep[] = [
    {
      id: "workspace",
      done: input.workspaceCount > 0,
      required: true,
      title: "Add a workspace",
      detail: "Pick a Git folder from the map menu. Departments are workspaces.",
    },
    {
      id: "agent",
      done: input.threadCount > 0,
      required: true,
      title: "Run one agent task",
      detail: "Start an agent and send one task. The triage rail shows who needs you.",
    },
    {
      id: "decision-surface",
      done: input.workItems.length > 0,
      required: true,
      title: "Open the work item editor",
      detail: "Each thread can carry a work item with an owner and acceptance criteria.",
    },
    {
      id: "decision",
      done: input.hasDecision,
      required: true,
      title: "Record a candidate decision",
      detail: "Isolated agents record commits; accepting one is evidence, the core mechanic.",
    },
    {
      id: "goal",
      done: goalCompleted > 0 || goalsWithEvidence,
      required: true,
      title: "Set a goal for this work",
      detail: "A goal is an outcome a department owns; work items contribute evidence to it.",
    },
    {
      id: "standing",
      done: assignmentResumed,
      required: false,
      title: "Optionally: turn it into a standing order",
      detail: "Assignments watch a branch and dispatch repair agents with a budget.",
    },
  ];
  const finished = steps.every((step) => step.done || !step.required);
  const visible = !input.dismissed && !finished;
  const current = steps.find((step) => !step.done) ?? null;
  const doneCount = steps.filter((step) => step.done).length;
  const index = current ? steps.indexOf(current) : -1;
  return {
    visible,
    current,
    next: index >= 0 && index + 1 < steps.length ? steps[index + 1] : null,
    completedCount: doneCount,
    total: steps.length,
    finished,
  };
}

export const MISSION_DISMISS_KEY = "caret.missionDismissed.v1";

export function readMissionDismissed(): boolean {
  try {
    return window.localStorage.getItem(MISSION_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeMissionDismissed(): void {
  try {
    window.localStorage.setItem(MISSION_DISMISS_KEY, "1");
  } catch {
    /* ignore */
  }
}
