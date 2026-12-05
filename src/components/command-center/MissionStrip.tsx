import { useMemo } from "react";
import type { Assignment, StrategySnapshot, WorkItemDetails } from "../../services/tauri";
import {
  deriveMission,
  type MissionInput,
  type MissionStep,
} from "./missionModel";

/**
 * The mission strip: a small, dismissable checklist above the triage rail.
 * Only the current step asks for attention (JIT); every completed step is a
 * medium feedback moment on its way to the first verified result.
 */
export function MissionStrip({
  workspaceCount,
  threadCount,
  workItems,
  snapshot,
  assignments,
  dismissed,
  onDismiss,
  onOpenStrategy,
}: {
  workspaceCount: number;
  threadCount: number;
  workItems: WorkItemDetails[];
  snapshot: StrategySnapshot | null;
  assignments: Assignment[];
  dismissed: boolean;
  onDismiss: () => void;
  onOpenStrategy: () => void;
}) {
  const input: MissionInput = useMemo(
    () => ({
      workspaceCount,
      threadCount,
      workItems,
      hasDecision: workItems.some((item) =>
        item.candidates?.some((candidate) => candidate.decision != null),
      ),
      snapshot,
      assignments,
      dismissed,
    }),
    [workspaceCount, threadCount, workItems, snapshot, assignments, dismissed],
  );
  const mission = deriveMission(input);
  if (!mission.visible || !mission.current) {
    return null;
  }
  const step: MissionStep = mission.current;
  return (
    <aside className="cc-mission" data-testid="cc-mission-strip" aria-label="Getting started">
      <div className="cc-mission__progress" aria-label={`Mission progress: ${mission.completedCount} of ${mission.total}`}>
        {Array.from({ length: mission.total }, (_, index) => (
          <span
            key={index}
            className={index < mission.completedCount ? "cc-mission__dot cc-mission__dot--done" : "cc-mission__dot"}
          />
        ))}
      </div>
      <div className="cc-mission__body">
        <p className="cc-mission__title">{step.title}</p>
        <p className="cc-mission__detail">{step.detail}</p>
      </div>
      <div className="cc-mission__actions">
        {step.id === "goal" ? (
          <button type="button" className="cc-cmd-btn cc-cmd-btn--primary" onClick={onOpenStrategy}>
            Open strategy
          </button>
        ) : null}
        <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost" onClick={onDismiss} title="You can resume this from the palette later">
          Dismiss
        </button>
      </div>
    </aside>
  );
}
