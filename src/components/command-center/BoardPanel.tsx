import { useEffect, useRef, useState } from "react";
import { readBoard, writeBoard, type BoardAction, type BoardAuthor, type BoardThread } from "../../services/tauri";
import type { WorkspaceInfo } from "../../types";
import { OverlayPanel } from "./OverlayPanel";
import "./board.css";

type Props = {
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string | null;
  teamAvailable: boolean;
  isTop: boolean;
  onClose: () => void;
  onOpenTeamService: () => void;
  onDraftAgent: (workspace: WorkspaceInfo, thread: BoardThread) => Promise<void>;
};

function newRequestId() {
  // The Web Crypto random source is available on desktop custom protocols.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function status(thread: BoardThread) {
  switch (thread.task?.state) {
    case "ready": return "Ready";
    case "claimed": return "Claimed";
    case "completed": return "Completed";
    default: return "Discussion";
  }
}

export function BoardPanel(props: Props) {
  const [workspaceId, setWorkspaceId] = useState(props.activeWorkspaceId ?? "");
  const [team, setTeam] = useState(false);
  const workspace = props.workspaces.find((item) => item.id === workspaceId) ?? props.workspaces[0];

  return (
    <OverlayPanel
      screenId="board"
      title="Board"
      onClose={props.onClose}
      wide
      isTop={props.isTop}
      actions={<button type="button" className="cc-cmd-btn" onClick={props.onOpenTeamService}>Team service</button>}
    >
      {workspace ? (
        <>
          <div className="caret-board__filters">
            <label>
              Workspace
              <select value={workspace.id} onChange={(event) => setWorkspaceId(event.target.value)}>
                {props.workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>
              Board
              <select value={team && props.teamAvailable ? "team" : "local"} onChange={(event) => setTeam(event.target.value === "team")}>
                <option value="local">Local</option>
                <option value="team" disabled={!props.teamAvailable}>Team</option>
              </select>
            </label>
          </div>
          <Channel
            key={`${workspace.id}:${team && props.teamAvailable}`}
            workspace={workspace}
            team={team && props.teamAvailable}
            active={props.isTop}
            onDraftAgent={props.onDraftAgent}
          />
        </>
      ) : <p>Add a workspace to start a board.</p>}
    </OverlayPanel>
  );
}

function Channel({ workspace, team, active, onDraftAgent }: {
  workspace: WorkspaceInfo;
  team: boolean;
  active: boolean;
  onDraftAgent: Props["onDraftAgent"];
}) {
  const [threads, setThreads] = useState<BoardThread[] | null>(null);
  const [actor, setActor] = useState<BoardAuthor | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BoardThread | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const invalidate = useRef(0);
  const selected = detail?.id === selectedId ? detail : null;

  useEffect(() => {
    if (!active) return;
    let current = true;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      const generation = invalidate.current;
      try {
        const board = await readBoard(workspace.id, team);
        if (current && generation === invalidate.current) {
          setThreads(board.threads);
          setActor(board.actor);
          if (selectedId) {
            const result = await readBoard(workspace.id, team, selectedId);
            if (current && generation === invalidate.current) {
              setDetail(result.threads[0] ?? null);
            }
          }
        }
      } catch (failure) {
        if (current && generation === invalidate.current) setError(String(failure));
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [active, refresh, selectedId, team, workspace.id]);

  async function submit(action: BoardAction) {
    if (busy) return false;
    invalidate.current += 1;
    setBusy(true);
    setError("");
    try {
      const { thread } = await writeBoard(workspace.id, team, action);
      setDetail(thread);
      setSelectedId(thread.id);
      setCreating(false);
      return true;
    } catch (failure) {
      setError(String(failure));
      return false;
    } finally {
      setBusy(false);
      setRefresh((value) => value + 1);
    }
  }

  async function draft(thread: BoardThread) {
    setBusy(true);
    setError("");
    try {
      await onDraftAgent(workspace, thread);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error ? <p role="alert" className="cc-assignments__error">{error} <button type="button" className="cc-cmd-btn" disabled={busy} onClick={() => {
        setError("");
        setRefresh((value) => value + 1);
      }}>Refresh</button></p> : null}
      <div className="caret-board">
        <nav aria-label="Board threads" className="caret-board__threads">
          <button type="button" className="cc-cmd-btn cc-cmd-btn--primary" disabled={busy} onClick={() => {
            setCreating(true);
            setSelectedId(null);
            setError("");
          }}>New thread</button>
          {!threads && !error ? <p role="status">Loading board…</p> : null}
          {threads?.length === 0 ? <p>No threads yet.</p> : null}
          {threads?.map((thread) => (
            <button type="button" key={thread.id} aria-current={selectedId === thread.id ? "true" : undefined}
              disabled={busy} onClick={() => {
                setCreating(false);
                setSelectedId(thread.id);
                setError("");
              }}
            >
              <strong>{thread.title}</strong>
              <span>{status(thread)} · {thread.root.author.label}</span>
            </button>
          ))}
        </nav>
        <section className="caret-board__detail" aria-label="Thread">
          {creating ? <CreateThread busy={busy} submit={submit} /> : selected ? (
            <ThreadDetail key={selected.id} thread={selected} actor={actor} busy={busy} submit={submit} draft={draft} />
          ) : selectedId && threads?.some((thread) => thread.id === selectedId) ? (
            <p role="status">Loading thread…</p>
          ) : selectedId ? (
            <p>That thread is no longer on the board.</p>
          ) : (
            <p>Select a thread or start a discussion.</p>
          )}
        </section>
      </div>
    </>
  );
}

function CreateThread({ busy, submit }: { busy: boolean; submit: (action: BoardAction) => Promise<boolean> }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [task, setTask] = useState(false);
  const id = useRef(newRequestId());
  return (
    <form className="caret-board__form" onSubmit={(event) => {
      event.preventDefault();
      void submit({ action: "create", requestId: id.current, title, body, task });
    }}>
      <h3>New thread</h3>
      <label>Title<input required maxLength={160} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Message<textarea required maxLength={4000} value={body} disabled={busy} onChange={(event) => setBody(event.target.value)} /></label>
      <label className="caret-board__check"><input type="checkbox" checked={task} disabled={busy} onChange={(event) => setTask(event.target.checked)} /> Make this a claimable task</label>
      <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={busy || !title.trim() || !body.trim()}>Post thread</button>
    </form>
  );
}

function ThreadDetail({ thread, actor, busy, submit, draft }: {
  thread: BoardThread;
  actor: BoardAuthor | null;
  busy: boolean;
  submit: (action: BoardAction) => Promise<boolean>;
  draft: (thread: BoardThread) => Promise<void>;
}) {
  const [reply, setReply] = useState("");
  const [summary, setSummary] = useState("");
  const requestId = useRef(newRequestId());
  const task = thread.task;
  const ownsClaim = task?.state === "claimed" && task.author.id === actor?.id;
  const target = { threadId: thread.id, revision: thread.revision };
  return (
    <>
      <h3>{thread.title}</h3>
      <p className="caret-board__meta">{status(thread)}{task?.state === "claimed" ? ` by ${task.author.label} · until ${new Date(task.expiresAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</p>
      {task?.state === "ready" ? <button type="button" className="cc-cmd-btn" disabled={busy} onClick={() => void submit({ action: "claim", ...target })}>Claim task</button> : null}
      {ownsClaim ? (
        <div className="caret-board__actions">
          <button type="button" className="cc-cmd-btn" disabled={busy} onClick={() => void draft(thread)}>Draft isolated agent</button>
          <button type="button" className="cc-cmd-btn" disabled={busy} onClick={() => void submit({ action: "renew", ...target })}>Extend claim</button>
          <button type="button" className="cc-cmd-btn" disabled={busy} onClick={() => void submit({ action: "release", ...target })}>Release claim</button>
        </div>
      ) : null}
      {task?.state === "completed" ? <aside className="caret-board__result"><strong>Result · {task.author.label}</strong><p>{task.summary}</p></aside> : null}
      <ol className="caret-board__messages">
        {[thread.root, ...thread.replies].map((message) => (
          <li key={`${message.author.id}:${message.id}`}>
            <strong>{message.author.label}</strong>
            <time dateTime={new Date(message.createdAtMs).toISOString()}>{new Date(message.createdAtMs).toLocaleString()}</time>
            <p>{message.body}</p>
          </li>
        ))}
      </ol>
      <form className="caret-board__form" onSubmit={(event) => {
        event.preventDefault();
        void submit({ action: "reply", threadId: thread.id, requestId: requestId.current, body: reply }).then((posted) => {
          if (posted) {
            requestId.current = newRequestId();
            setReply("");
          }
        });
      }}>
        <label>Reply<textarea required maxLength={4000} value={reply} disabled={busy} onChange={(event) => setReply(event.target.value)} /></label>
        <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={busy || !reply.trim()}>Post reply</button>
      </form>
      {ownsClaim ? (
        <form className="caret-board__form" onSubmit={(event) => {
          event.preventDefault();
          void submit({ action: "complete", ...target, summary });
        }}>
          <label>Result or evidence link<textarea required maxLength={4000} value={summary} disabled={busy} onChange={(event) => setSummary(event.target.value)} /></label>
          <button type="submit" className="cc-cmd-btn" disabled={busy || !summary.trim()}>Complete task</button>
        </form>
      ) : null}
    </>
  );
}
