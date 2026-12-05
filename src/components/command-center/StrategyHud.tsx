import { useCallback, useEffect, useMemo, useState } from "react";
import { OverlayPanel } from "./OverlayPanel";
import {
  deleteGoal,
  exportGoalBriefing,
  getStrategySnapshot,
  listAssignments,
  listGoals,
  saveGoal,
  setGoalStatus,
  type Assignment,
  type Goal,
  type GoalInput,
  type GoalStatus,
  type StrategySnapshot,
} from "../../services/tauri";
import { botIdentityFor } from "../../utils/botIdentity";
import { emitFeedback, setFeedbackStrength } from "./feedback/feedbackBus";
import type { FeedbackStrength } from "./feedback/feedbackTiers";
import type { WorkspaceInfo } from "../../types";

/**
 * The strategy HUD: "watch the stats" (game-loop-roadmap §6B). Every number
 * is an outcome or a state with an honest tooltip; unknown spend says
 * unknown. Progression is evidence-based personal bests — no points, no
 * leaderboards.
 */

type Draft = GoalInput & { id: string | null; revision: number | null };

function emptyDraft(workspaceId: string): Draft {
  return {
    id: null,
    revision: null,
    title: "",
    owner: "",
    outcome: "",
    workspaceId,
    minAccepted: 1,
    budgetTokens: null,
    dependsOn: [],
  };
}

function statusLabel(status: GoalStatus): string {
  return status === "active" ? "active" : status === "completed" ? "completed" : "retired";
}

function eventLabel(event: StrategySnapshot["recentEvents"][number]): string {
  const note = event.note ?? "";
  switch (event.kind) {
    case "candidate_accepted":
      return `Candidate accepted${note ? ` — ${note}` : ""}`;
    case "candidate_declined":
      return `Candidate declined${note ? ` — ${note}` : ""}`;
    case "checks_green":
      return "CI checks green on a candidate";
    case "checks_red":
      return "CI checks red on a candidate";
    case "run_failed":
      return "A run failed";
    case "assignment_escalated":
      return `Escalated: ${note || "a standing order"} needs a decision`;
    case "goal_completed":
      return `Goal completed: ${note || ""}`;
    case "assignment_dispatched":
      return `Dispatched: ${note || "repair run"}`;
    case "assignment_resolved":
      return `Repair run finished: ${note || ""}`;
    default:
      return note || event.kind;
  }
}

const EVENT_TONE: Record<string, "error" | "success" | "info"> = {
  run_failed: "error",
  checks_red: "error",
  candidate_declined: "info",
  checks_green: "success",
  candidate_accepted: "success",
  goal_completed: "success",
  assignment_escalated: "error",
};

export function StrategyHud({
  onClose,
  workspaces,
  feedbackStrength,
  onFeedbackStrengthChange,
  onOpenAssignments,
  isTop = true,
}: {
  onClose: () => void;
  workspaces: WorkspaceInfo[];
  feedbackStrength: FeedbackStrength;
  onFeedbackStrengthChange: (next: FeedbackStrength) => void;
  onOpenAssignments: () => void;
  /** False when another overlay opened above; non-top screens go inert. */
  isTop?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<StrategySnapshot | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [working, setWorking] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [snapshotData, goalList, assignmentList] = await Promise.all([
        getStrategySnapshot(),
        listGoals(),
        listAssignments(),
      ]);
      setSnapshot(snapshotData);
      setGoals(goalList);
      setAssignments(assignmentList);
      setError("");
    } catch (loadError) {
      setError(String(loadError));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const workspaceName = useMemo(() => {
    const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
    return (workspaceId: string) => byId.get(workspaceId) ?? workspaceId.slice(0, 8);
  }, [workspaces]);

  async function save() {
    if (!draft || working) return;
    setWorking(true);
    setError("");
    try {
      await saveGoal(draft);
      setDraft(null);
      await reload();
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setWorking(false);
    }
  }

  async function complete(goal: Goal) {
    if (working) return;
    setWorking(true);
    try {
      await setGoalStatus(goal.id, "completed");
      emitFeedback("large", {
        kind: "goal_completed",
        label: `Goal completed: ${goal.title}`,
        workspaceId: goal.workspaceId,
      });
      await reload();
    } catch (completeError) {
      setError(String(completeError));
    } finally {
      setWorking(false);
    }
  }

  async function retire(goal: Goal) {
    if (working) return;
    setWorking(true);
    try {
      await setGoalStatus(goal.id, "retired");
      await reload();
    } catch (retireError) {
      setError(String(retireError));
    } finally {
      setWorking(false);
    }
  }

  async function remove(goal: Goal) {
    if (working) return;
    setWorking(true);
    try {
      await deleteGoal(goal.id);
      await reload();
    } catch (deleteError) {
      setError(String(deleteError));
    } finally {
      setWorking(false);
    }
  }

  async function briefing(goal: Goal) {
    if (working) return;
    setWorking(true);
    try {
      const destination = await exportGoalBriefing(goal.id);
      if (destination) {
        setError("");
        setInfo(`Briefing written to ${destination}`);
      }
    } catch (briefingError) {
      setError(String(briefingError));
    } finally {
      setWorking(false);
    }
  }

  const activeGoals = goals.filter((goal) => goal.status === "active");
  const progress = snapshot?.progression;

  return (
    <OverlayPanel
      screenId="strategy"
      title="Strategy"
      onClose={onClose}
      isTop={isTop}
      wide
      actions={
        <>
          <label className="cc-strategy__strength">
            Feedback
            <select
              value={feedbackStrength}
              onChange={(event) => {
                const next = event.target.value as FeedbackStrength;
                setFeedbackStrength(next);
                onFeedbackStrengthChange(next);
              }}
            >
              <option value="full">Full</option>
              <option value="reduced">Reduced</option>
              <option value="off">Off</option>
            </select>
          </label>
          <button type="button" className="cc-cmd-btn" onClick={onOpenAssignments}>
            Assignments
          </button>
        </>
      }
    >
        {error ? <p className="cc-assignments__error" role="alert">{error}</p> : null}
        {info ? <p role="status">{info}</p> : null}
        {progress ? (
          <div className="cc-strategy__rank" title="Your rank comes from recorded evidence only — no points, no decay.">
            <strong>{progress.rank}</strong>
            {progress.nextRank && progress.nextRequirement ? (
              <span>
                {" "}· next: {progress.nextRank} ({progress.nextRequirement})
              </span>
            ) : (
              <span> · top rank reached</span>
            )}
          </div>
        ) : null}
        {!snapshot ? <p role="status">Loading the board…</p> : null}
        {snapshot?.unknownNotes?.length ? (
          <details className="cc-strategy__unknowns">
            <summary>Honest unknowns ({snapshot.unknownNotes.length})</summary>
            <ul>
              {snapshot.unknownNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>
        ) : null}
        <section className="cc-strategy__section">
          <header className="cc-strategy__section-head">
            <h3>Goals</h3>
            <button
              type="button"
              className="cc-cmd-btn"
              disabled={working || activeGoals.length > 0 && draft === null && workspaces.length === 0}
              onClick={() => setDraft(emptyDraft(workspaces[0]?.id ?? ""))}
            >
              New goal
            </button>
          </header>
          {snapshot?.goals?.length === 0 && goals.length === 0 && !draft ? (
            <p>
              No goals yet. A goal is an outcome a department owns — the loop starts by
              setting one.
            </p>
          ) : null}
          <ul className="cc-assignments__list">
            {goals.map((goal) => {
              const view = snapshot?.goals.find((entry) => entry.goal.id === goal.id);
              const evidence = view?.shipped ?? 0;
              return (
                <li key={goal.id} className="cc-assignments__item">
                  <div className="cc-assignments__item-head">
                    <strong>{goal.title}</strong>
                    <span>{statusLabel(goal.status)}</span>
                  </div>
                  <div
                    className="cc-strategy__progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={goal.minAccepted}
                    aria-valuenow={Math.min(evidence, goal.minAccepted)}
                    aria-label={`Evidence for ${goal.title}`}
                    title={`${evidence} of ${goal.minAccepted} accepted candidates`}
                  >
                    <div
                      className="cc-strategy__progress-fill"
                      style={{
                        inlineSize: `${Math.min(100, (evidence / Math.max(1, goal.minAccepted)) * 100)}%`,
                      }}
                    />
                  </div>
                  <p>
                    {evidence} shipped · {view?.declined ?? 0} declined ·{" "}
                    {view?.linkedWorkItems ?? 0} linked work item{(view?.linkedWorkItems ?? 0) === 1 ? "" : "s"} ·{" "}
                    {view && view.tokens != null
                      ? `${view.tokens} observed tokens`
                      : "spend unknown"}
                  </p>
                  {goal.dependsOn.length > 0 ? (
                    <p>Depends on {goal.dependsOn.map((id) => goals.find((item) => item.id === id)?.title ?? "unavailable goal").join(", ")}.</p>
                  ) : null}
                  {view && view.stuck.length > 0 ? (
                    <ul className="cc-assignments__notes">
                      {view.stuck.map((stuck) => (
                        <li key={`${goal.id}-${stuck.threadId}`}>{stuck.reason}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="cc-assignments__actions">
                    {goal.status === "active" ? (
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--primary"
                        disabled={working} onClick={() => void complete(goal)}>
                        Mark complete
                      </button>
                    ) : null}
                    <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                      disabled={working} onClick={() => void briefing(goal)}>
                      Briefing
                    </button>
                    <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                      disabled={working}
                      onClick={() =>
                        setDraft({
                          id: goal.id,
                          revision: goal.revision,
                          title: goal.title,
                          owner: goal.owner,
                          outcome: goal.outcome,
                          workspaceId: goal.workspaceId,
                          minAccepted: goal.minAccepted,
                          budgetTokens: goal.budgetTokens,
                          dependsOn: goal.dependsOn,
                        })
                      }
                    >
                      Edit
                    </button>
                    {goal.status !== "retired" ? (
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                        disabled={working} onClick={() => void retire(goal)}>
                        Retire
                      </button>
                    ) : (
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost cc-cmd-btn--danger"
                        disabled={working} onClick={() => void remove(goal)}>
                        Delete
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {draft ? (
            <form
              className="cc-assignments__editor"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <h3>{draft.id ? "Edit goal" : "New goal"}</h3>
              <label>
                Title
                <input
                  required
                  maxLength={160}
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </label>
              <label>
                Department
                <select
                  required
                  value={draft.workspaceId}
                  onChange={(event) => setDraft({ ...draft, workspaceId: event.target.value })}
                >
                  <option value="">Choose a workspace…</option>
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Outcome (acceptance)
                <textarea
                  required
                  maxLength={4000}
                  value={draft.outcome}
                  onChange={(event) => setDraft({ ...draft, outcome: event.target.value })}
                />
              </label>
              <label>
                Owner
                <input
                  required
                  maxLength={160}
                  value={draft.owner}
                  onChange={(event) => setDraft({ ...draft, owner: event.target.value })}
                />
              </label>
              <div className="cc-assignments__row">
                <label>
                  Evidence required (accepted candidates)
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={draft.minAccepted}
                    onChange={(event) =>
                      setDraft({ ...draft, minAccepted: Number(event.target.value) })
                    }
                  />
                </label>
                <label>
                  Token budget (empty = none)
                  <input
                    type="number"
                    min={0}
                    value={draft.budgetTokens ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        budgetTokens:
                          event.target.value === "" ? null : Number(event.target.value),
                      })
                    }
                  />
                </label>
              </div>
              {goals.some((goal) => goal.id !== draft.id) ? (
                <fieldset>
                  <legend>Depends on</legend>
                  {goals.filter((goal) => goal.id !== draft.id).map((goal) => (
                    <label key={goal.id}>
                      <input type="checkbox" checked={draft.dependsOn.includes(goal.id)}
                        onChange={(event) => setDraft({
                          ...draft,
                          dependsOn: event.target.checked
                            ? [...draft.dependsOn, goal.id]
                            : draft.dependsOn.filter((id) => id !== goal.id),
                        })} />
                      {goal.title}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <div className="cc-assignments__actions">
                <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={working}>
                  {working ? "Saving…" : "Save goal"}
                </button>
                <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost" disabled={working} onClick={() => setDraft(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </section>
        <section className="cc-strategy__section">
          <h3>Departments</h3>
          {snapshot?.departments?.length === 0 ? <p>No workspaces yet.</p> : null}
          <ul className="cc-strategy__departments">
            {snapshot?.departments.map((department) => (
              <li key={department.workspaceId}>
                <strong>{department.name}</strong>
                <span title={`Shipped ${department.shipped} · stuck ${department.stuck}`}>
                  {department.shipped} shipped · {department.stuck} stuck
                </span>
                <span
                  title={
                    department.tokens != null
                      ? `${department.tokens} tokens recorded`
                      : "The runtime has not reported usage yet; unknown, not zero"
                  }
                >
                  {department.tokens != null ? `${department.tokens} tok` : "spend unknown"}
                </span>
                {department.escalatedAssignments > 0 ? (
                  <span className="cc-strategy__flag">escalated</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        <section className="cc-strategy__section">
          <h3>Org</h3>
          {goals.length === 0 && assignments.length === 0 ? (
            <p>No goals or standing orders yet. The org chart grows from both.</p>
          ) : null}
          <ul className="cc-strategy__org">
            {goals
              .filter((goal) => goal.status === "active")
              .map((goal) => {
                const bots = assignments.filter(
                  (assignment) =>
                    assignment.workspaceId === goal.workspaceId &&
                    assignment.goalId === goal.id,
                );
                const botsHere = assignments.filter(
                  (assignment) =>
                    assignment.workspaceId === goal.workspaceId &&
                    assignment.goalId !== goal.id,
                );
                return (
                  <li key={goal.id}>
                    <strong>{goal.title}</strong>
                    <span> → {workspaceName(goal.workspaceId)}</span>
                    <span>
                      {bots.length > 0
                        ? ` · standing orders: ${bots
                            .map((assignment) =>
                              botIdentityFor(assignment, workspaceName(assignment.workspaceId)).name,
                            )
                            .join(", ")}`
                        : botsHere.length > 0
                          ? ` · standing orders here: ${botsHere
                              .map((assignment) =>
                                botIdentityFor(assignment, workspaceName(assignment.workspaceId))
                                  .name,
                              )
                              .join(", ")}`
                          : " · no standing orders yet"}
                    </span>
                  </li>
                );
              })}
            {snapshot?.departments
              .filter((department) => department.designated)
              .map((department) => (
                <li key={`dept-${department.workspaceId}`}>
                  <strong>{department.name}</strong>
                  <span> → bot-run department</span>
                </li>
              ))}
          </ul>
        </section>
        <section className="cc-strategy__section">
          <h3>Notable events</h3>
          {snapshot?.recentEvents?.length ? (
            <ul className="cc-strategy__events">
              {snapshot.recentEvents.map((event) => (
                <li key={event.id} className={`cc-strategy__event cc-strategy__event--${EVENT_TONE[event.kind] ?? "info"}`}>
                  <span className="cc-strategy__event-label">{eventLabel(event)}</span>
                  <span className="cc-strategy__event-where">{workspaceName(event.workspaceId)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing notable yet. Wins and blockers will show up here.</p>
          )}
        </section>
    </OverlayPanel>
  );
}
