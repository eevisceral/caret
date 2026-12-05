import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  launchSdkCloudAgent,
  listSdkCloudAgents,
  promptSdkCloudAgent,
  stopSdkCloudAgent,
  type SdkCloudAgent,
} from "../../services/tauri";
import { sidecarEvent } from "../../services/cursorSdk/sdkToAppServer";
import { OverlayPanel } from "./OverlayPanel";
import "./board.css";

type Props = {
  isTop: boolean;
  onClose: () => void;
};

type LiveRun = { agentId: string; turnId: string; text: string };

export function CloudAgentsPanel({ isTop, onClose }: Props) {
  const [agents, setAgents] = useState<SdkCloudAgent[] | null>(null);
  const [launched, setLaunched] = useState<SdkCloudAgent[]>([]);
  const [transcripts, setTranscripts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [startingRef, setStartingRef] = useState("main");
  const [task, setTask] = useState("");
  const [openPr, setOpenPr] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [live, setLive] = useState<LiveRun | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const shown = new Map<string, SdkCloudAgent>();
  for (const agent of launched) shown.set(agent.id, agent);
  for (const agent of agents ?? []) shown.set(agent.id, { ...shown.get(agent.id), ...agent });
  const rows = [...shown.values()];

  function remember(agent: SdkCloudAgent) {
    setLaunched((current) => [agent, ...current.filter((item) => item.id !== agent.id)]);
  }

  async function refresh() {
    const next = await listSdkCloudAgents();
    setAgents(next);
  }

  useEffect(() => {
    if (!isTop) return;
    let current = true;
    void listSdkCloudAgents().then(
      (next) => { if (current) setAgents(next); },
      (failure: unknown) => { if (current) setError(String(failure)); },
    );
    return () => { current = false; };
  }, [isTop]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen<{ message?: { method?: string; params?: { threadId?: string; delta?: string; outcome?: string } } }>(
      "app-server-event",
      (event) => {
        const message = event.payload.message;
        const threadId = message?.params?.threadId;
        if (!threadId) return;
        if (message?.method === sidecarEvent.textDelta && message.params?.delta) {
          setLive((current) => current?.agentId === threadId
            ? { ...current, text: current.text + message.params?.delta }
            : current);
        }
        if (message?.method === sidecarEvent.turnCompleted) {
          const outcome = message.params?.outcome ?? "finished";
          const current = liveRef.current;
          if (current?.agentId === threadId) {
            const text = current.text;
            setTranscripts((saved) => ({ ...saved, [threadId]: `${saved[threadId] ?? ""}${text}` }));
            setLaunched((agents) => agents.map((agent) => agent.id === threadId
              ? { ...agent, status: outcome, summary: text.slice(0, 180) || agent.summary }
              : agent));
            setLive(null);
          }
          void refresh().catch((failure: unknown) => setError(String(failure)));
        }
      },
    ).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  async function launch() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const brief = task.trim();
      const agentId = await launchSdkCloudAgent({
        repoUrl,
        startingRef,
        autoCreatePr: openPr,
      });
      remember({
        id: agentId,
        name: repoUrl.replace(/\/$/, "").split("/").pop() || agentId,
        summary: brief,
        status: "running",
      });
      setSelectedId(agentId);
      setLive({ agentId, turnId: "", text: "" });
      const turnId = await promptSdkCloudAgent(agentId, brief);
      setLive((current) => current?.agentId === agentId ? { ...current, turnId } : current);
      setTask("");
      await refresh();
    } catch (failure) {
      setLive(null);
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function follow(agentId: string) {
    if (busy || !followUp.trim()) return;
    setBusy(true);
    setError("");
    try {
      setLive({ agentId, turnId: "", text: "" });
      const turnId = await promptSdkCloudAgent(agentId, followUp);
      setLive((current) => current?.agentId === agentId ? { ...current, turnId } : current);
      setFollowUp("");
    } catch (failure) {
      setLive(null);
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  const selected = rows.find((agent) => agent.id === selectedId) ?? null;
  const transcript = selected
    ? `${transcripts[selected.id] ?? ""}${live?.agentId === selected.id ? live.text : ""}`
    : "";

  return (
    <OverlayPanel screenId="cloud" title="Cloud agents" onClose={onClose} isTop={isTop} wide>
      {error ? <p role="alert" className="cc-assignments__error">{error}</p> : null}
      <form className="caret-board__form" onSubmit={(event) => {
        event.preventDefault();
        void launch();
      }}>
        <label>
          Repository
          <input required type="url" value={repoUrl} disabled={busy}
            placeholder="https://github.com/org/repo"
            onChange={(event) => setRepoUrl(event.target.value)} />
        </label>
        <label>
          Branch
          <input value={startingRef} disabled={busy} maxLength={200}
            onChange={(event) => setStartingRef(event.target.value)} />
        </label>
        <label>
          Task
          <textarea required value={task} disabled={busy} maxLength={8000}
            onChange={(event) => setTask(event.target.value)} />
        </label>
        <label className="caret-board__check">
          <input type="checkbox" checked={openPr} disabled={busy}
            onChange={(event) => setOpenPr(event.target.checked)} />
          Open a pull request when the run finishes
        </label>
        <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={busy || !repoUrl.trim() || !task.trim()}>
          {busy ? "Starting…" : "Launch cloud agent"}
        </button>
      </form>
      <div className="caret-board">
        <nav aria-label="Cloud agents" className="caret-board__threads">
          {!agents && launched.length === 0 && !error ? <p role="status">Loading cloud agents…</p> : null}
          {rows.length === 0 && agents ? <p>No cloud agents yet. Launch one with a repository and a task.</p> : null}
          {rows.map((agent) => (
            <button type="button" key={agent.id} aria-current={selectedId === agent.id ? "true" : undefined}
              onClick={() => setSelectedId(agent.id)}>
              <strong>{agent.name || agent.id}</strong>
              <span>{agent.status}{agent.summary ? ` · ${agent.summary}` : ""}</span>
            </button>
          ))}
        </nav>
        <section className="caret-board__detail" aria-label="Cloud agent">
          {selected ? (
            <>
              <p className="caret-board__meta">{selected.id}</p>
              <p>{transcript || selected.summary || "No summary yet."}</p>
              {live?.agentId === selected.id ? (
                <>
                  {!transcript ? <p role="status">Working…</p> : null}
                  <button type="button" className="cc-cmd-btn" disabled={busy || !live.turnId}
                    onClick={() => void stopSdkCloudAgent(selected.id, live.turnId).catch((failure: unknown) => setError(String(failure)))}>
                    Stop run
                  </button>
                </>
              ) : (
                <form className="caret-board__form" onSubmit={(event) => {
                  event.preventDefault();
                  void follow(selected.id);
                }}>
                  <label>
                    Follow-up
                    <textarea value={followUp} disabled={busy} maxLength={8000}
                      onChange={(event) => setFollowUp(event.target.value)} />
                  </label>
                  <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={busy || !followUp.trim()}>
                    Send follow-up
                  </button>
                </form>
              )}
            </>
          ) : <p>Select a cloud agent, or launch one.</p>}
        </section>
      </div>
    </OverlayPanel>
  );
}
