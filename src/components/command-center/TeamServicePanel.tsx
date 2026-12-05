import { useCallback, useEffect, useState } from "react";
import { OverlayPanel } from "./OverlayPanel";
import {
  clearServiceClientCredential,
  getCaretServiceStatus,
  setServiceClientCredential,
  serviceCreateIdentity,
  serviceRevokeIdentity,
  servicePullWorkItems,
  takeSharedWorkItem,
  type SharedWorkItem,
  startCaretService,
  stopCaretService,
  type ServiceStatus,
} from "../../services/tauri";
import type { AppSettings } from "../../types";

/**
 * Team service control plane: start/stop the local host, manage identities
 * (tokens shown exactly once), and point the app at a running service.
 * The service stores decisions with actor, authority, target revision and
 * expiry, plus an append-only audit log.
 */
export function TeamServicePanel({
  onClose,
  appSettings,
  workspaceId,
  onSettingsPatch,
  isTop = true,
}: {
  onClose: () => void;
  appSettings: AppSettings | null;
  workspaceId: string | null;
  onSettingsPatch: (patch: Partial<AppSettings>) => Promise<void>;
  /** False when another overlay opened above; non-top screens go inert. */
  isTop?: boolean;
}) {
  const [status, setStatus] = useState<ServiceStatus | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [working, setWorking] = useState(false);
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"human" | "service">("human");
  const [scopes, setScopes] = useState("");
  const [serviceUrl, setServiceUrl] = useState(appSettings?.caretServiceUrl ?? "");
  const [clientToken, setClientToken] = useState("");
  const [shared, setShared] = useState<{ workspaceId: string; items: SharedWorkItem[] } | null>(null);

  async function loadSharedWork() {
    if (!workspaceId || working) return;
    setWorking(true);
    setError("");
    try {
      const { items } = await servicePullWorkItems(workspaceId);
      setShared({ workspaceId, items });
    } catch (error) {
      setError(String(error));
    } finally {
      setWorking(false);
    }
  }

  async function takeOwnership(item: SharedWorkItem) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      const updated = await takeSharedWorkItem(item.id, item.revision);
      setShared((current) => current && ({
        ...current,
        items: current.items.map((entry) => entry.id === updated.id ? updated : entry),
      }));
      setInfo(`You now own ${updated.title}.`);
    } catch (error) {
      setError(String(error));
    } finally {
      setWorking(false);
    }
  }

  const reload = useCallback(async () => {
    try {
      setStatus(await getCaretServiceStatus());
      setError("");
    } catch (statusError) {
      setError(String(statusError));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function start() {
    if (working) return;
    setWorking(true);
    try {
      const started = await startCaretService();
      if (started.adminToken) {
        setInfo(
          `Service admin credential (shown once): ${started.adminToken} — service on ${started.bind}:${started.port}.`,
        );
      } else {
        setInfo(`Service running on 127.0.0.1:${started.port}.`);
      }
      await reload();
    } catch (startError) {
      setError(String(startError));
    } finally {
      setWorking(false);
    }
  }

  async function stop() {
    if (working) return;
    setWorking(true);
    try {
      await stopCaretService();
      setInfo("Service stopped.");
      await reload();
    } catch (stopError) {
      setError(String(stopError));
    } finally {
      setWorking(false);
    }
  }

  async function createIdentity() {
    if (working || !label.trim() || !scopes.trim()) return;
    setWorking(true);
    try {
      const created = await serviceCreateIdentity(
        label.trim(),
        kind,
        scopes.split(",").map((scope) => scope.trim()).filter(Boolean),
      );
      setInfo(`Credential for ${created.identity.label} (shown once): ${created.token}`);
      setLabel("");
      setScopes("");
      await reload();
    } catch (createError) {
      setError(String(createError));
    } finally {
      setWorking(false);
    }
  }

  async function revoke(id: string) {
    if (working) return;
    setWorking(true);
    try {
      await serviceRevokeIdentity(id);
      await reload();
    } catch (revokeError) {
      setError(String(revokeError));
    } finally {
      setWorking(false);
    }
  }

  async function saveConnection() {
    const url = serviceUrl.trim().replace(/\/+$/, "");
    if (!url || !clientToken.trim() || working) return;
    setWorking(true);
    setError("");
    setInfo("");
    try {
      await setServiceClientCredential(url, clientToken.trim());
      await onSettingsPatch({ caretServiceUrl: url });
      setClientToken("");
      setInfo("Connected. Credential saved in Keychain.");
    } catch (connectionError) {
      setError(String(connectionError));
    } finally {
      setWorking(false);
    }
  }

  async function clearConnection() {
    if (working) return;
    setWorking(true);
    setError("");
    setInfo("");
    try {
      await clearServiceClientCredential();
      await onSettingsPatch({ caretServiceUrl: null });
      setClientToken("");
      setServiceUrl("");
      setInfo("Client connection removed.");
    } catch (connectionError) {
      setError(String(connectionError));
    } finally {
      setWorking(false);
    }
  }

  return (
    <OverlayPanel
      screenId="team-service"
      title="Team service"
      onClose={onClose}
      isTop={isTop}
    >
        {error ? <p className="cc-assignments__error" role="alert">{error}</p> : null}
        {info ? <p role="status">{info}</p> : null}
        {status ? (
          <p>
            {status.running
              ? `Running on 127.0.0.1:${status.port}.`
              : "Not running."}{" "}
            {status.workItems} shared work item{status.workItems === 1 ? "" : "s"},{" "}
            {status.auditEntries} audit entr{status.auditEntries === 1 ? "y" : "ies"}.
          </p>
        ) : (
          <p role="status">Loading service status…</p>
        )}
        <div className="cc-assignments__actions">
          {status?.running ? (
            <button type="button" className="cc-cmd-btn" disabled={working} onClick={() => void stop()}>
              Stop service
            </button>
          ) : (
            <button type="button" className="cc-cmd-btn cc-cmd-btn--primary" disabled={working} onClick={() => void start()}>
              {working ? "Starting…" : "Start local service"}
            </button>
          )}
        </div>
        <form className="cc-assignments__editor" onSubmit={(event) => {
          event.preventDefault();
          void createIdentity();
        }}>
          <h3>New identity</h3>
          <label>Label
            <input required maxLength={160} value={label}
              onChange={(event) => setLabel(event.target.value)} />
          </label>
          <label>Kind
            <select value={kind} onChange={(event) => setKind(event.target.value === "service" ? "service" : "human")}>
              <option value="human">Human</option>
              <option value="service">Service</option>
            </select>
          </label>
          <label>Repository scopes (comma-separated, or *)
            <input required value={scopes} placeholder="owner/repo, owner/other"
              onChange={(event) => setScopes(event.target.value)} />
          </label>
          <button type="submit" className="cc-cmd-btn cc-cmd-btn--primary" disabled={working}>Create identity</button>
        </form>
        <details className="cc-assignments__memory" open={Boolean(status?.identities?.length)}>
          <summary>Identities ({status?.identities.length ?? 0})</summary>
          <ul>
            {status?.identities.map((identity) => (
              <li key={identity.id}>
                {identity.label} ({identity.kind}
                {identity.revoked ? ", revoked" : ""}) · scopes:{" "}
                {identity.scopes.join(", ")}
                {!identity.revoked ? (
                  <button type="button" className="cc-cmd-btn cc-cmd-btn--ghost cc-cmd-btn--danger"
                    disabled={working} onClick={() => void revoke(identity.id)}>
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
        <form className="cc-assignments__editor" onSubmit={(event) => {
          event.preventDefault();
          void saveConnection();
        }}>
          <h3>Connect as a client</h3>
          <label>Service URL (http://127.0.0.1:port)
            <input value={serviceUrl} placeholder="http://127.0.0.1:45920"
              onChange={(event) => setServiceUrl(event.target.value)} />
          </label>
          <label>Client credential
            <input type="password" autoComplete="off" value={clientToken} disabled={working}
              onChange={(event) => setClientToken(event.target.value)} />
          </label>
          <p>Use a local port from your SSH tunnel for a service on another Mac.</p>
          <button type="submit" className="cc-cmd-btn" disabled={working || !serviceUrl.trim() || !clientToken.trim()}>
            Verify and save connection
          </button>
          {appSettings?.caretServiceUrl ? (
            <button type="button" className="cc-cmd-btn" disabled={working} onClick={() => void clearConnection()}>
              Remove connection
            </button>
          ) : null}
        </form>
        {appSettings?.caretServiceUrl && workspaceId ? (
          <section className="cc-assignments__editor" aria-label="Shared work">
            <h3>Shared work</h3>
            <button type="button" className="cc-cmd-btn" disabled={working} onClick={() => void loadSharedWork()}>
              Load shared work for this repository
            </button>
            {shared?.workspaceId === workspaceId && (shared.items.length > 0 ? (
              <ul>
                {shared.items.map((item) => (
                  <li key={item.id}>
                    <strong>{item.title}</strong> · {item.owner}
                    <p>{item.acceptance}</p>
                    {item.decisions.map((decision, index) => (
                      <p key={index}>
                        {decision.actor} {decision.accepted ? "accepted" : "declined"} {decision.commit.slice(0, 12)}
                        {decision.expired ? " (expired)" : ""}
                      </p>
                    ))}
                    {!item.decisions.some((decision) => decision.accepted && !decision.expired) ? (
                      <button type="button" className="cc-cmd-btn" disabled={working}
                        onClick={() => void takeOwnership(item)}>
                        Take ownership
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <p>No shared work for this repository.</p>)}
          </section>
        ) : null}
    </OverlayPanel>
  );
}
