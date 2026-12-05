import { message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DebugEntry } from "../types";
import type { WorkspaceInfo, WorkspaceSettings } from "../types";
import {
  addWorkspace as addWorkspaceService,
  connectWorkspace as connectWorkspaceService,
  listWorkspaces,
  pickWorkspacePath,
  removeWorkspace as removeWorkspaceService,
  updateWorkspaceSettings as updateWorkspaceSettingsService,
} from "../services/tauri";

type UseWorkspacesOptions = {
  onDebug?: (entry: DebugEntry) => void;
};

const DIALOG_ERR_MAX = 500;

let connectErrorDialog: Promise<unknown> | null = null;

function errorTextForDialog(error: unknown, max: number) {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function useWorkspaces(options: UseWorkspacesOptions = {}) {
  const [storedWorkspaces, setStoredWorkspaces] = useState<WorkspaceInfo[]>([]);
  const storedWorkspacesRef = useRef<WorkspaceInfo[]>([]);
  storedWorkspacesRef.current = storedWorkspaces;
  const [sessionReadyIds, setSessionReadyIds] = useState(() => new Set<string>());
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);
  const { onDebug } = options;

  /** After a successful connect+list (or app-server ready), server `connected` can still be false. */
  const markWorkspaceSessionReady = useCallback((id: string) => {
    setSessionReadyIds((prev) => {
      if (prev.has(id)) {
        return prev;
      }
      return new Set([...prev, id]);
    });
  }, []);

  const workspaces = useMemo(
    () =>
      storedWorkspaces.map((w) => ({
        ...w,
        connected: w.connected || sessionReadyIds.has(w.id),
      })),
    [storedWorkspaces, sessionReadyIds],
  );

  const markWorkspaceConnected = useCallback(
    (id: string) => {
      setStoredWorkspaces((prev) =>
        prev.map((entry) => (entry.id === id ? { ...entry, connected: true } : entry)),
      );
      markWorkspaceSessionReady(id);
    },
    [markWorkspaceSessionReady],
  );

  const markWorkspacesDisconnected = useCallback(() => {
    setSessionReadyIds(new Set());
    setStoredWorkspaces((previous) =>
      previous.map((workspace) => ({ ...workspace, connected: false })),
    );
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    try {
      const entries = await listWorkspaces();
      setStoredWorkspaces(entries);
      setActiveWorkspaceId((prev) => {
        if (!prev) {
          return prev;
        }
        return entries.some((entry) => entry.id === prev) ? prev : null;
      });
      setHasLoaded(true);
      setWorkspaceLoadError(null);
      return entries;
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      console.error("Failed to load workspaces", err);
      setWorkspaceLoadError(text.trim() || "Could not load workspaces.");
      setHasLoaded(true);
      return undefined;
    }
  }, []);

  useEffect(() => {
    void refreshWorkspaces();
  }, [refreshWorkspaces]);

  const activeWorkspace = useMemo(
    () => workspaces.find((entry) => entry.id === activeWorkspaceId) ?? null,
    [activeWorkspaceId, workspaces],
  );

  const addWorkspace = useCallback(async () => {
    const selection = await pickWorkspacePath();
    if (!selection) {
      return null;
    }
    try {
      const added = await addWorkspaceService(selection, null);
      onDebug?.({
        id: `${Date.now()}-client-add-workspace`,
        timestamp: Date.now(),
        source: "client",
        label: "workspace/add",
        payload: {
          path: selection,
          addedCount: added.length,
          paths: added.map((w) => w.path),
        },
      });
      if (added.length === 0) {
        return null;
      }
      setStoredWorkspaces((prev) => [...prev, ...added]);
      // Multi-repo: backend may return several workspaces; UI treats the first as active.
      setActiveWorkspaceId(added[0].id);
      if (added.length > 1) {
        await message(
          "Multiple repositories were added (up to 5 from a single folder). The first is active; the others appear on the map.",
          { title: "Workspaces", kind: "info" },
        );
      }
      return added[0];
    } catch (error) {
      onDebug?.({
        id: `${Date.now()}-client-add-workspace-error`,
        timestamp: Date.now(),
        source: "error",
        label: "workspace/add error",
        payload: error instanceof Error ? error.message : String(error),
      });
      await message(errorTextForDialog(error, DIALOG_ERR_MAX), {
        title: "Workspaces",
        kind: "error",
      });
      throw error;
    }
  }, [onDebug]);

  const connectWorkspace = useCallback(
    async (entry: WorkspaceInfo) => {
      onDebug?.({
        id: `${Date.now()}-client-connect-workspace`,
        timestamp: Date.now(),
        source: "client",
        label: "workspace/connect",
        payload: { workspaceId: entry.id, path: entry.path },
      });
      setStoredWorkspaces((prev) =>
        prev.map((w) => (w.id === entry.id ? { ...w, connected: true } : w)),
      );
      try {
        await connectWorkspaceService(entry.id);
        markWorkspaceSessionReady(entry.id);
      } catch (error) {
        setStoredWorkspaces((prev) =>
          prev.map((w) => (w.id === entry.id ? { ...w, connected: false } : w)),
        );
        onDebug?.({
          id: `${Date.now()}-client-connect-workspace-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/connect error",
          payload: error instanceof Error ? error.message : String(error),
        });
        if (!connectErrorDialog) {
          const text = `${entry.name}: ${errorTextForDialog(error, DIALOG_ERR_MAX)}`;
          connectErrorDialog = message(text, {
            title: "Workspace",
            kind: "error",
          }).finally(() => {
            connectErrorDialog = null;
          });
        }
        await connectErrorDialog;
        throw error;
      }
    },
    [markWorkspaceSessionReady, onDebug],
  );

  const removeWorkspace = useCallback(
    async (
      workspaceId: string,
      options?: { cleanup?: boolean; discardChanges?: boolean },
    ) => {
      onDebug?.({
        id: `${Date.now()}-client-remove-workspace`,
        timestamp: Date.now(),
        source: "client",
        label: "workspace/remove",
        payload: { workspaceId, cleanup: options?.cleanup ?? false },
      });
      try {
        await removeWorkspaceService(workspaceId, options);
        setStoredWorkspaces((prev) => prev.filter((entry) => entry.id !== workspaceId));
        setActiveWorkspaceId((current) =>
          current === workspaceId ? null : current,
        );
        setSessionReadyIds((prev) => {
          if (!prev.has(workspaceId)) {
            return prev;
          }
          const next = new Set(prev);
          next.delete(workspaceId);
          return next;
        });
      } catch (error) {
        onDebug?.({
          id: `${Date.now()}-client-remove-workspace-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/remove error",
          payload: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    [onDebug],
  );

  const updateWorkspaceSettings = useCallback(
    async (workspaceId: string, settings: WorkspaceSettings) => {
      if (!storedWorkspacesRef.current.some((w) => w.id === workspaceId)) {
        return;
      }
      let previous: WorkspaceInfo | null = null;
      setStoredWorkspaces((prev) =>
        prev.map((entry) => {
          if (entry.id !== workspaceId) {
            return entry;
          }
          previous = entry;
          return { ...entry, settings };
        }),
      );
      try {
        const updated = await updateWorkspaceSettingsService(workspaceId, settings);
        setStoredWorkspaces((prev) =>
          prev.map((entry) => {
            if (entry.id !== workspaceId) {
              return entry;
            }
            return { ...updated, connected: entry.connected };
          }),
        );
        return updated;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        const gone = !storedWorkspacesRef.current.some((w) => w.id === workspaceId);
        if (previous) {
          const restore = previous;
          setStoredWorkspaces((prev) => {
            if (!prev.some((e) => e.id === workspaceId)) {
              return prev;
            }
            return prev.map((entry) => (entry.id === workspaceId ? restore : entry));
          });
        }
        if (gone && /not found/i.test(msg)) {
          return;
        }
        onDebug?.({
          id: `${Date.now()}-client-update-workspace-settings-error`,
          timestamp: Date.now(),
          source: "error",
          label: "workspace/settings error",
          payload: msg,
        });
        await message(errorTextForDialog(error, DIALOG_ERR_MAX), {
          title: "Workspace",
          kind: "error",
        });
      }
    },
    [onDebug],
  );

  return {
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    setActiveWorkspaceId,
    addWorkspace,
    connectWorkspace,
    markWorkspaceConnected,
    markWorkspacesDisconnected,
    markWorkspaceSessionReady,
    removeWorkspace,
    updateWorkspaceSettings,
    hasLoaded,
    workspaceLoadError,
    refreshWorkspaces,
  };
}
