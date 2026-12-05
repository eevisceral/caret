import { ask } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { emitFeedback } from "./command-center/feedback/feedbackBus";
import {
  deleteWorkItem,
  listGoals,
  getCandidateIntegrationTarget,
  getWorkCandidateDiff,
  integrateWorkCandidate,
  getProviderCapabilities,
  listExternalAttempts,
  observeGitHubWorkflow,
  listWorkItems,
  promoteWorkCandidate,
  pushDecisionToService,
  recordExternalAttempt,
  refreshCandidateChecks,
  saveWorkItem,
  updateWorkCandidate,
  type CandidateCheckEvidence,
  type ExternalAttempt,
  type ProviderCapabilities,
  type Goal,
  type WorkItemDetails,
} from "../services/tauri";

export function WorkItemEditor({ workspaceId, threadId, isolated }: {
  workspaceId: string;
  threadId: string;
  isolated: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<ProviderCapabilities[] | null>(null);
  const [draft, setDraft] = useState<WorkItemDetails | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState(false);

  const [reviewer, setReviewer] = useState("");
  const [rationale, setRationale] = useState("");
  const [selectedCandidate, setSelectedCandidate] = useState<number | null>(null);
  const candidates = draft?.candidates;
  const latestCandidate = candidates?.at(-1);
  const candidate = selectedCandidate === null ? latestCandidate : candidates?.[selectedCandidate];

  /** Freshness of the displayed candidate's evidence. */
  const staleness: string[] = [];
  if (candidate) {
    if (draft?.checkoutHead && candidate.commit !== draft.checkoutHead) {
      staleness.push("Checkout moved on since this commit was recorded");
    }
    if (!candidate.decision && !candidate.checks) {
      staleness.push("No CI checks recorded");
    }
    if (candidate.checks?.truncated) {
      staleness.push("Check list truncated");
    }
  }

  const [checking, setChecking] = useState(false);

  function refreshChecks(commit: string) {
    if (saving || checking || draft?.revision === undefined) return;
    setChecking(true);
    setStatus("");
    void refreshCandidateChecks(workspaceId, threadId, draft.revision, commit).then(
      (item) => {
        setDraft(item);
        setStatus("Check evidence recorded against this commit.");
        const latest = item.candidates?.find((entry) => entry.commit === commit);
        const checks = latest?.checks;
        const allGreen =
          checks != null &&
          checks.checks.length > 0 &&
          checks.checks.every((check) => check.conclusion === "success");
        emitFeedback("medium", {
          kind: allGreen ? "checks_green" : "checks_red",
          label: allGreen
            ? "CI green on the candidate"
            : "CI red or incomplete on the candidate",
          workspaceId,
          threadId,
        });
      },
      (error: unknown) => setStatus(String(error)),
    ).finally(() => setChecking(false));
  }

  async function pushDecision(commit: string, accepted: boolean) {
    if (saving || !draft?.revision) return;
    setSaving(true);
    setStatus("");
    try {
      await pushDecisionToService({
        workspaceId,
        threadId,
        revision: draft.revision,
        commit,
        accepted,
      });
      setStatus("Decision recorded in the team service.");
    } catch (pushError) {
      setStatus(String(pushError));
    } finally {
      setSaving(false);
    }
  }

  async function removeWorkItem() {
    if (saving || !draft?.revision) return;
    if (!await ask(
      "Delete this work item with its candidates and decisions? This cannot be undone.",
      { title: "Delete work item", kind: "warning" },
    )) return;
    setSaving(true);
    setStatus("");
    void deleteWorkItem(workspaceId, threadId).then(
      () => {
        setDraft({ threadId, title: "", owner: "", acceptance: "" });
        setSelectedCandidate(null);
        setStatus("Work item deleted.");
      },
      (error: unknown) => setStatus(String(error)),
    ).finally(() => setSaving(false));
  }

  const [reviewing, setReviewing] = useState(false);
  const [diff, setDiff] = useState<Awaited<ReturnType<typeof getWorkCandidateDiff>> | null>(null);
  const [diffError, setDiffError] = useState("");
  const commit = candidate?.commit;

  // Linked goal (optional): which outcome this work item evidences.
  const [goals, setGoals] = useState<Goal[]>([]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void listGoals().then(
      (data) => { if (current) setGoals(data); },
      () => { if (current) setGoals([]); },
    );
    return () => { current = false; };
  }, [open]);

  // External attempts recorded for this workspace (runs started outside Caret).
  const [attempts, setAttempts] = useState<ExternalAttempt[] | null>(null);
  const [attemptNote, setAttemptNote] = useState("");
  const [attemptProvider, setAttemptProvider] = useState("");
  const [workflowRunId, setWorkflowRunId] = useState("");
  const [observingWorkflow, setObservingWorkflow] = useState(false);

  async function observeWorkflow() {
    setObservingWorkflow(true);
    setStatus("");
    try {
      await observeGitHubWorkflow(workspaceId, workflowRunId.trim());
      setAttempts(await listExternalAttempts(workspaceId));
    } catch (error) {
      setStatus(String(error));
    } finally {
      setObservingWorkflow(false);
    }
  }
  useEffect(() => {
    if (!open) return;
    let current = true;
    void listExternalAttempts(workspaceId).then(
      (data) => { if (current) setAttempts(data); },
      () => { if (current) setAttempts([]); },
    );
    return () => { current = false; };
  }, [open, workspaceId]);

  async function recordAttempt(revision: string) {
    if (!attemptNote.trim() || !attemptProvider.trim()) return;
    try {
      await recordExternalAttempt({
        workspaceId,
        revision,
        provider: attemptProvider,
        note: attemptNote,
        recordedBy: draft?.owner || "operator",
      });
      setAttempts(await listExternalAttempts(workspaceId));
      setAttemptNote("");
      setAttemptProvider("");
    } catch (attemptError) {
      setStatus(String(attemptError));
    }
  }

  useEffect(() => {
    setDiff(null);
    setDiffError("");
    if (!open || !reviewing || !commit) return;
    let current = true;
    void getWorkCandidateDiff(workspaceId, threadId, commit).then(
      (data) => { if (current) setDiff(data); },
      (error: unknown) => { if (current) setDiffError(String(error)); },
    );
    return () => { current = false; };
  }, [commit, open, reviewing, threadId, workspaceId]);

  function prepareIntegration(commit: string) {
    if (saving || edited || draft?.revision === undefined) return;
    setSaving(true);
    setStatus("");
    void promoteWorkCandidate(workspaceId, threadId, draft.revision, commit).then(
      (branch) => setStatus(`Integration branch ready: ${branch}`),
      (error: unknown) => setStatus(String(error)),
    ).finally(() => setSaving(false));
  }

  async function integrate(commit: string) {
    if (saving || edited || draft?.revision === undefined) return;
    setSaving(true);
    setStatus("");
    try {
      const target = await getCandidateIntegrationTarget(workspaceId);
      if (!await ask(
        `Fast-forward the source workspace’s ${target.branch} branch from ${target.revision.slice(0, 12)} to ${commit.slice(0, 12)}?`,
        { title: "Integrate accepted candidate", kind: "warning" },
      )) return;
      await integrateWorkCandidate(workspaceId, threadId, draft.revision, commit, target);
      setStatus(`Integrated locally into ${target.branch}.`);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setSaving(false);
    }
  }

  function changeCandidate(action: Parameters<typeof updateWorkCandidate>[3]) {
    if (saving || edited || draft?.revision === undefined) return;
    setSaving(true);
    setStatus("");
    void updateWorkCandidate(workspaceId, threadId, draft.revision, action).then(
      (item) => {
        setDraft(item);
        if (action.action === "record") setSelectedCandidate(null);
        setRationale("");
        setStatus(action.action === "record" ? "Candidate recorded." : "Decision recorded.");
        if (action.action === "record") {
          emitFeedback("small", {
            kind: "candidate_recorded",
            label: "Candidate recorded",
            workspaceId,
            threadId,
          });
        }
        if (action.action === "decide") {
          const kind =
            action.accepted
              ? ("candidate_accepted" as const)
              : ("candidate_declined" as const);
          emitFeedback(action.accepted ? "large" : "medium", {
            kind,
            label: action.accepted
              ? "Candidate accepted — evidence recorded"
              : "Candidate declined",
            workspaceId,
            threadId,
          });
        }
      },
      (error: unknown) => setStatus(String(error)),
    ).finally(() => setSaving(false));
  }

  useEffect(() => {
    if (!open) return;
    let current = true;
    setDraft(null);
    setEdited(false);
    setSelectedCandidate(null);
    setStatus("");
    void listWorkItems(workspaceId).then(
      (items) => {
        if (current) {
          setDraft(items.find((item) => item.threadId === threadId) ?? {
            threadId, title: "", owner: "", acceptance: "",
          });
          setStatus("");
        }
      },
      (error: unknown) => {
        if (current) setStatus(String(error));
      },
    );
    return () => { current = false; };
  }, [open, threadId, workspaceId]);

  useEffect(() => {
    if (!open) return;
    let current = true;
    void getProviderCapabilities().then(
      (rows) => { if (current) setCapabilities(rows); },
      () => { if (current) setCapabilities([]); },
    );
    return () => { current = false; };
  }, [open]);

  return (
    <details className="caret-work-item" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Work item</summary>
      {!draft && !status && open ? <p role="status">Loading work item…</p> : null}
      {draft && open ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          setSaving(true);
          setStatus("");
          void saveWorkItem(workspaceId, draft).then(
            (item) => {
              setDraft(item);
              setStatus("Saved.");
              setEdited(false);
            },
            (error: unknown) => setStatus(String(error)),
          ).finally(() => setSaving(false));
        }}>
          <label>Title<input disabled={saving} required maxLength={160} value={draft.title}
            onChange={(event) => { setEdited(true); setDraft({ ...draft, title: event.target.value }); }} /></label>
          <label>Owner<input disabled={saving} required maxLength={160} value={draft.owner}
            onChange={(event) => { setEdited(true); setDraft({ ...draft, owner: event.target.value }); }} /></label>
          <label>Acceptance criteria<textarea disabled={saving} required maxLength={4000} value={draft.acceptance}
            onChange={(event) => { setEdited(true); setDraft({ ...draft, acceptance: event.target.value }); }} /></label>
          <label>Goal (optional — contributes evidence)
            <select disabled={saving} value={draft.goalId ?? ""}
              onChange={(event) => { setEdited(true); setDraft({ ...draft, goalId: event.target.value || null }); }}>
              <option value="">No goal</option>
              {goals.filter((goal) => goal.status === "active").map((goal) => (
                <option key={goal.id} value={goal.id}>{goal.title}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={saving}>{saving ? "Saving…" : "Save work item"}</button>
        </form>
      ) : null}
      {open && isolated && draft?.revision !== undefined ? (
        <>
          <button type="button" className="cc-cmd-btn" disabled={saving || edited} onClick={() => changeCandidate({ action: "record" })}>
            Record current commit
          </button>
          {candidates && candidates.length > 1 ? (
            <label>
              Candidate history
              <select value={selectedCandidate ?? candidates.length - 1}
                onChange={(event) => {
                  setSelectedCandidate(Number(event.target.value));
                  setRationale("");
                }}>
                {candidates.map((entry, index) => (
                  <option key={`${entry.commit}:${index}`} value={index}>
                    {entry.commit.slice(0, 12)} · {entry.decision ? (entry.decision.accepted ? "Accepted" : "Declined") : "Undecided"}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {candidate ? (
            <div>
              <p title={candidate.commit}>Candidate <code>{candidate.commit.slice(0, 12)}</code></p>
              <p>{candidate.acceptance}</p>
              {staleness.length > 0 ? (
                <ul className="caret-candidate-staleness" role="note">
                  {staleness.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              ) : null}
              {candidate.checks ? (
                <CheckEvidenceList evidence={candidate.checks} />
              ) : null}
              {!candidate.decision ? (
                <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                  disabled={saving || checking || edited} onClick={() => refreshChecks(candidate.commit)}>
                  {checking ? "Loading checks…" : candidate.checks ? "Refresh CI checks" : "Load CI checks"}
                </button>
              ) : null}
              <details onToggle={(event) => setReviewing(event.currentTarget.open)}>
                <summary>Review committed diff</summary>
                {reviewing && diffError ? <p role="alert">{diffError}</p> : null}
                {reviewing && !diff && !diffError ? <p role="status">Loading diff…</p> : null}
                {reviewing && diff ? (
                  <>
                    <p>{diff.changedFiles} changed files</p>
                    {diff.truncated ? <p>Preview limited to 512 KiB. Inspect the full commits in Git.</p> : null}
                    <pre className="caret-candidate-diff"><code>{diff.patch || "No file changes."}</code></pre>
                  </>
                ) : null}
              </details>
              {candidate.decision ? (
                <>
                  <p>{candidate.decision.accepted ? "Accepted" : "Declined"} by {candidate.decision.reviewer}. {candidate.decision.rationale}</p>
                  {candidate.decision.accepted && draft.acceptance === candidate.acceptance ? (
                    <div className="cc-work-item__decision-row">
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--primary"
                        disabled={saving || edited}
                        onClick={() => void integrate(candidate.commit)}>
                        Integrate into source
                      </button>
                      <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                        disabled={saving || edited} onClick={() => prepareIntegration(candidate.commit)}>
                        Branch only
                      </button>
                    </div>
                  ) : null}
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost" disabled={saving} onClick={() => {
                    const decision = candidate.decision;
                    if (!decision) return;
                    void pushDecision(candidate.commit, decision.accepted);
                  }}>
                    Push to team service
                  </button>
                </>
              ) : candidate === latestCandidate ? (
                <form onSubmit={(event) => event.preventDefault()}>
                  <label>Reviewer<input value={reviewer} disabled={saving} maxLength={160}
                    onChange={(event) => setReviewer(event.target.value)} /></label>
                  <label>Rationale<textarea value={rationale} disabled={saving} maxLength={4000}
                    onChange={(event) => setRationale(event.target.value)} /></label>
                  <div className="cc-work-item__decision-row">
                    <button type="button" className="cc-cmd-btn cc-cmd-btn--primary"
                      disabled={saving || edited || !reviewer.trim() || !rationale.trim()}
                      onClick={() => changeCandidate({
                        action: "decide", commit: candidate.commit, reviewer, rationale, accepted: true,
                      })}>
                      Accept
                    </button>
                    <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost"
                      disabled={saving || edited || !reviewer.trim() || !rationale.trim()}
                      onClick={() => changeCandidate({
                        action: "decide", commit: candidate.commit, reviewer, rationale, accepted: false,
                      })}>
                      Decline
                    </button>
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {status && open ? <p role="status">{status}</p> : null}
      {open ? (
        <details className="caret-external-attempts">
          <summary>External attempts ({attempts?.length ?? 0})</summary>
          {capabilities && capabilities.length > 0 ? (
            <ul>
              {capabilities.map((source) => (
                <li key={source.id}>
                  {source.label}. {source.launch}. {source.usage}
                  {source.cancel.explanation ? ` ${source.cancel.explanation}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          {attempts && attempts.length > 0 ? (
            <ul>
              {attempts.slice().reverse().map((attempt) => (
                <li key={attempt.id} title={attempt.revision}>
                  <code>{attempt.revision.slice(0, 12)}</code> · {attempt.provider} ·{" "}
                  {attempt.workflow
                    ? `Run #${attempt.workflow.runId}, attempt ${attempt.workflow.attempt} · ${attempt.workflow.conclusion ?? attempt.workflow.status}`
                    : `${attempt.note} (${attempt.recordedBy})`}
                </li>
              ))}
            </ul>
          ) : null}
          <form onSubmit={(event) => {
            event.preventDefault();
            void observeWorkflow();
          }}>
            <label>GitHub Actions run ID
              <input required inputMode="numeric" pattern="[0-9]+" maxLength={20}
                value={workflowRunId} disabled={observingWorkflow}
                onChange={(event) => setWorkflowRunId(event.target.value)} />
            </label>
            <button type="submit" className="cc-cmd-btn" disabled={observingWorkflow || !workflowRunId.trim()}>
              {observingWorkflow ? "Checking…" : "Fetch run status"}
            </button>
          </form>
          <form onSubmit={(event) => {
            event.preventDefault();
            void recordAttempt(draft?.checkoutHead || "");
          }}>
            <label>Provider
              <input required maxLength={160} value={attemptProvider} placeholder="terminal, CI, another machine…"
                onChange={(event) => setAttemptProvider(event.target.value)} />
            </label>
            <label>Note
              <input required maxLength={2000} value={attemptNote}
                onChange={(event) => setAttemptNote(event.target.value)} />
            </label>
            <button type="submit" className="cc-cmd-btn" disabled={!draft?.checkoutHead}>
              Record attempt at {draft?.checkoutHead ? draft.checkoutHead.slice(0, 12) : "current HEAD"}
            </button>
          </form>
        </details>
      ) : null}
      {open && draft?.revision !== undefined ? (
        <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost cc-cmd-btn--danger caret-work-item-delete"
          disabled={saving} onClick={() => void removeWorkItem()}>
          Delete work item
        </button>
      ) : null}
    </details>
  );
}

function CheckEvidenceList({ evidence }: { evidence: CandidateCheckEvidence }) {
  return (
    <details className="caret-candidate-checks">
      <summary>
        CI checks ({evidence.checks.filter((check) => check.conclusion === "success").length} passed of{" "}
        {evidence.checks.length}) from {evidence.repository}
      </summary>
      {evidence.truncated ? <p role="note">List truncated; view the rest on GitHub.</p> : null}
      <ul>
        {evidence.checks.map((check) => (
          <li key={check.id}>
            {check.name}: {check.status}
            {check.conclusion ? ` · ${check.conclusion}` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}
