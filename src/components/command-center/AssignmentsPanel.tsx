import { useCallback, useEffect, useMemo, useState } from "react";
import { OverlayPanel } from "./OverlayPanel";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  appendAssignmentMemory,
  deleteAssignment,
  listGoals,
  getSchedulerStatus,
  listAssignments,
  runAssignmentNow,
  saveAssignment,
  setAssignmentPaused,
  type Assignment,
  type AssignmentInput,
  type SchedulerTickOutcome,
} from "../../services/tauri";
import { botIdentityFor, escalationNotification } from "../../utils/botIdentity";
import type { WorkspaceInfo } from "../../types";

type Draft = AssignmentInput & { memoryAuthor: string; memoryText: string };
type GoalOption = { id: string; title: string };

function emptyDraft(): Draft {
  return {
    id: null,
    revision: null,
    name: "",
    workspaceId: "",
    branch: "",
    workflowFilter: "",
    prompt: "",
    owner: "",
    acceptance: "",
    maxConcurrent: 1,
    maxRetriesPerRevision: 1,
    tokenBudget: null,
    memoryAuthor: "",
    memoryText: "",
  };
}

function draftFrom(assignment: Assignment): Draft {
  return {
    id: assignment.id,
    revision: assignment.revision,
    name: assignment.name,
    workspaceId: assignment.workspaceId,
    branch: assignment.branch,
    workflowFilter: assignment.workflowFilter,
    prompt: assignment.prompt,
    owner: assignment.owner,
    acceptance: assignment.acceptance,
    maxConcurrent: assignment.maxConcurrent,
    maxRetriesPerRevision: assignment.maxRetriesPerRevision,
    tokenBudget: assignment.tokenBudget,
    memoryAuthor: "",
    memoryText: "",
  };
}

function describeState(dispatch: Assignment["dispatches"][number]): string {
  switch (dispatch.state.state) {
    case "queued":
      return "queued";
    case "dispatched":
      return "running";
    case "exhausted":
      return "gave up";
    case "resolved":
      return dispatch.state.succeeded ? "finished" : "failed";
    default:
      return "unknown";
  }
}

export function AssignmentsPanel({
  onClose,
  workspaces,
  isTop = true,
}: {
  onClose: () => void;
  workspaces: WorkspaceInfo[];
  /** False when another overlay opened above; non-top screens go inert. */
  isTop?: boolean;
}) {
  const [assignments, setAssignments] = useState<Assignment[] | null>(null);
  const [goalOptions, setGoalOptions] = useState<GoalOption[]>([]);
  const [status, setStatus] = useState<Record<string, SchedulerTickOutcome>>({});
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [working, setWorking] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [list, tickStatus, goals] = await Promise.all([
        listAssignments(),
        getSchedulerStatus(),
        listGoals(),
      ]);
      setAssignments(list);
      setGoalOptions(goals.filter((goal) => goal.status === "active"));
      setStatus(tickStatus);
      setError("");
    } catch (loadError) {
      setError(String(loadError));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const workspaceLabel = useMemo(() => {
    const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
    return (workspaceId: string) => byId.get(workspaceId) ?? workspaceId.slice(0, 8);
  }, [workspaces]);

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    const input: AssignmentInput = {
      id: draft.id,
      revision: draft.revision,
      name: draft.name,
      workspaceId: draft.workspaceId,
      branch: draft.branch,
      workflowFilter: draft.workflowFilter,
      prompt: draft.prompt,
      owner: draft.owner,
      acceptance: draft.acceptance,
      maxConcurrent: draft.maxConcurrent,
      maxRetriesPerRevision: draft.maxRetriesPerRevision,
      tokenBudget: draft.tokenBudget,
    };
    try {
      await saveAssignment(input);
      setDraft(null);
      await reload();
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function togglePause(assignment: Assignment) {
    if (working) return;
    setWorking(assignment.id);
    try {
      await setAssignmentPaused(assignment.id, !assignment.paused);
      await reload();
    } catch (pauseError) {
      setError(String(pauseError));
    } finally {
      setWorking(null);
    }
  }

  async function raiseRetryBound(assignment: Assignment) {
    if (working) return;
    setWorking(assignment.id);
    try {
      await saveAssignment({
        id: assignment.id,
        revision: assignment.revision,
        name: assignment.name,
        workspaceId: assignment.workspaceId,
        branch: assignment.branch,
        workflowFilter: assignment.workflowFilter,
        prompt: assignment.prompt,
        owner: assignment.owner,
        acceptance: assignment.acceptance,
        maxConcurrent: assignment.maxConcurrent,
        maxRetriesPerRevision: Math.min(10, assignment.maxRetriesPerRevision + 1),
        tokenBudget: assignment.tokenBudget,
        goalId: assignment.goalId ?? null,
      });
      // Raising the bound resumes the standing order.
      await setAssignmentPaused(assignment.id, false);
      await reload();
    } catch (raiseError) {
      setError(String(raiseError));
    } finally {
      setWorking(null);
    }
  }

  async function remove(assignment: Assignment) {
    if (working) return;
    if (!await ask(
      `Delete the assignment "${assignment.name}"? Dispatch history goes with it.`,
      { title: "Delete assignment", kind: "warning" },
    )) return;
    setWorking(assignment.id);
    try {
      await deleteAssignment(assignment.id);
      await reload();
    } catch (deleteError) {
      setError(String(deleteError));
    } finally {
      setWorking(null);
    }
  }

  async function checkNow(assignment: Assignment) {
    if (working) return;
    setWorking(assignment.id);
    try {
      const outcome = await runAssignmentNow(assignment.id);
      setStatus((prev) => ({ ...prev, [assignment.id]: outcome }));
      await reload();
    } catch (checkError) {
      setError(String(checkError));
    } finally {
      setWorking(null);
    }
  }

  async function addMemory(assignment: Assignment) {
    if (!draft || working || !draft.memoryText.trim()) return;
    setWorking(assignment.id);
    try {
      await appendAssignmentMemory(
        assignment.id,
        assignment.revision,
        draft.memoryAuthor.trim() || draft.owner || "operator",
        draft.memoryText,
      );
      setDraft((prev) => (prev ? { ...prev, memoryText: "" } : prev));
      await reload();
    } catch (memoryError) {
      setError(String(memoryError));
    } finally {
      setWorking(null);
    }
  }

  const canSave = draft != null
    && draft.name.trim().length > 0
    && draft.workspaceId.trim().length > 0
    && draft.prompt.trim().length > 0
    && draft.owner.trim().length > 0
    && draft.acceptance.trim().length > 0;

  return (
    <OverlayPanel
      screenId="assignments"
      title="Recurring assignments"
      onClose={onClose}
      isTop={isTop}
      actions={
        <button type="button" className="cc-cmd-btn" onClick={() => setDraft(emptyDraft())} disabled={saving}>
          New assignment
        </button>
      }
    >
        {error ? <p className="cc-assignments__error" role="alert">{error}</p> : null}
        {!assignments ? <p role="status">Loading assignments…</p> : null}
        {assignments?.length === 0 && !draft ? (
          <p>
            No recurring assignments yet. One watches a GitHub branch for failing
            check runs and dispatches an isolated agent to repair the failing revision.
          </p>
        ) : null}
        <ul className="cc-assignments__list">
          {assignments?.map((assignment) => {
            const tick = status[assignment.id];
            const botName = botIdentityFor(assignment, workspaceLabel(assignment.workspaceId)).name;
            const exhaustedCount = assignment.dispatches.filter(
              (dispatch) => dispatch.state.state === "exhausted",
            ).length;
            return (
              <li key={assignment.id} className="cc-assignments__item">
                <div className="cc-assignments__item-head">
                  <strong title={assignment.name}>{botName}</strong>
                  <span>
                    {assignment.name !== botName ? ` · ${assignment.name}` : ""}
                    {assignment.paused ? " · paused" : ""}
                    {assignment.escalated ? " · escalated" : ""}
                  </span>
                </div>
                {assignment.escalated ? (
                  <div className="cc-assignments__escalation" role="alert">
                    <p>{escalationNotification(botName, assignment.name, Math.max(1, exhaustedCount)).body}</p>
                    <div className="cc-assignments__actions">
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--primary"
                        disabled={working === assignment.id}
                        onClick={() => void togglePause(assignment)}>
                        Resume
                      </button>
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                        disabled={working === assignment.id}
                        onClick={() => void raiseRetryBound(assignment)}>
                        Raise retry bound
                      </button>
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost cc-cmd-btn--danger"
                        disabled={working === assignment.id}
                        onClick={() => void remove(assignment)}>
                        Retire
                      </button>
                    </div>
                  </div>
                ) : null}
                <p>
                  {assignment.branch.trim() || "Default branch"} ·{" "}
                  {assignment.maxConcurrent} concurrent ·{" "}
                  {assignment.maxRetriesPerRevision}{" "}
                  {assignment.maxRetriesPerRevision === 1 ? "retry" : "retries"} ·{" "}
                  {assignment.tokenBudget != null
                    ? `${assignment.tokenBudget} tok budget`
                    : "no budget"}
                </p>
                {assignment.dispatches.length > 0 ? (
                  <details className="cc-assignments__dispatches">
                    <summary>
                      Dispatch history ({assignment.dispatches.length})
                    </summary>
                    <ul>
                      {assignment.dispatches.slice().reverse().map((dispatch) => (
                        <li key={`${dispatch.eventKey}:${dispatch.attempts}:${dispatch.state.state}`}>
                          <code>{dispatch.revision.slice(0, 12)}</code> ·{" "}
                          {describeState(dispatch)} · attempt {dispatch.attempts}
                          {dispatch.error ? ` · ${dispatch.error}` : ""}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {tick?.notes?.length ? (
                  <ul className="cc-assignments__notes" aria-label="Scheduler notes">
                    {tick.notes.map((note) => <li key={note}>{note}</li>)}
                  </ul>
                ) : null}
                <div className="cc-assignments__actions">
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                    disabled={working === assignment.id}
                    onClick={() => void checkNow(assignment)}>
                    {working === assignment.id ? "Checking…" : "Run check now"}
                  </button>
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                    disabled={working === assignment.id}
                    onClick={() => void togglePause(assignment)}>
                    {assignment.paused ? "Resume" : "Pause"}
                  </button>
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                    disabled={working === assignment.id}
                    onClick={() => setDraft(draftFrom(assignment))}>
                    Edit
                  </button>
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost cc-cmd-btn--danger"
                    disabled={working === assignment.id}
                    onClick={() => void remove(assignment)}>
                    Delete
                  </button>
                </div>
                {assignment.memory.length > 0 ? (
                  <details className="cc-assignments__memory">
                    <summary>Operational memory ({assignment.memory.length})</summary>
                    <ul>
                      {assignment.memory.slice().reverse().map((note, index) => (
                        <li key={`${note.atMs}-${index}`}>
                          <span title={note.author}>{note.author}</span>: {note.text}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {draft?.id === assignment.id ? (
                  <form className="cc-assignments__memory-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void addMemory(assignment);
                    }}>
                    <label>
                      Author
                      <input value={draft.memoryAuthor} disabled={working === assignment.id}
                        maxLength={160}
                        onChange={(event) => setDraft({ ...draft, memoryAuthor: event.target.value })} />
                    </label>
                    <label>
                      Note for future runs
                      <textarea value={draft.memoryText} disabled={working === assignment.id}
                        maxLength={2000} required
                        onChange={(event) => setDraft({ ...draft, memoryText: event.target.value })} />
                    </label>
                    <button type="submit" className="cc-cmd-btn" disabled={working === assignment.id || !draft.memoryText.trim()}>
                      Add memory note
                    </button>
                  </form>
                ) : null}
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
            <h3>{draft.id ? "Edit assignment" : "New assignment"}</h3>
            <label>Name
              <input required maxLength={160} value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label>Workspace to watch
              <select required value={draft.workspaceId}
                onChange={(event) => setDraft({ ...draft, workspaceId: event.target.value })}>
                <option value="">Choose a workspace…</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
                ))}
              </select>
            </label>
            <label>Goal (optional — dispatches evidence the goal)
              <select value={draft.goalId ?? ""}
                onChange={(event) => setDraft({ ...draft, goalId: event.target.value || null })}>
                <option value="">No goal</option>
                {goalOptions.filter((goal) => goal.id !== draft.id).map((goal) => (
                  <option key={goal.id} value={goal.id}>{goal.title}</option>
                ))}
              </select>
            </label>
            <label>Branch (empty = default)
              <input value={draft.branch} placeholder="main"
                onChange={(event) => setDraft({ ...draft, branch: event.target.value })} />
            </label>
            <label>Only checks starting with (empty = any)
              <input value={draft.workflowFilter} placeholder="test"
                onChange={(event) => setDraft({ ...draft, workflowFilter: event.target.value })} />
            </label>
            <label>Prompt for the repair agent
              <textarea required maxLength={8000} value={draft.prompt}
                onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} />
            </label>
            <label>Owner
              <input required maxLength={160} value={draft.owner}
                onChange={(event) => setDraft({ ...draft, owner: event.target.value })} />
            </label>
            <label>Acceptance criteria
              <textarea required maxLength={4000} value={draft.acceptance}
                onChange={(event) => setDraft({ ...draft, acceptance: event.target.value })} />
            </label>
            <div className="cc-assignments__row">
              <label>Max concurrent runs
                <input type="number" min={1} max={16} required value={draft.maxConcurrent}
                  onChange={(event) =>
                    setDraft({ ...draft, maxConcurrent: Number(event.target.value) })} />
              </label>
              <label>Retries per revision
                <input type="number" min={0} max={10} required value={draft.maxRetriesPerRevision}
                  onChange={(event) =>
                    setDraft({ ...draft, maxRetriesPerRevision: Number(event.target.value) })} />
              </label>
              <label>Token budget per run (empty = none)
                <input type="number" min={0} value={draft.tokenBudget ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      tokenBudget: event.target.value === "" ? null : Number(event.target.value),
                    })} />
              </label>
            </div>
            <div className="cc-assignments__actions">
              <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={saving || !canSave}>
                {saving ? "Saving…" : "Save assignment"}
              </button>
              <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}
    </OverlayPanel>
  );
}
