import { useCallback, useEffect, useMemo, useRef } from "react";
import type { WorkspaceInfo } from "../types";

type UseWorkspaceRestoreOptions = {
  workspaces: WorkspaceInfo[];
  hasLoaded: boolean;
  connectWorkspace: (workspace: WorkspaceInfo) => Promise<void>;
  listThreadsForWorkspace: (workspace: WorkspaceInfo) => Promise<void>;
  onSessionReady?: (workspaceId: string) => void;
};

/**
 * Eagerly connects each workspace and loads its thread list once per session.
 * - Dedupes parallel work (add flow + effect + workspace switch)
 * - Only marks a workspace "synced" after connect + thread list both succeed, so failures retry
 * - Prunes when a workspace is removed
 *
 * The sync `useEffect` depends on a stable `workspaceIdKey` (sorted ids) so we do not re-trigger
 * when only non-identity fields (e.g. `connected`, settings) change; it always reads the latest
 * `WorkspaceInfo` from a ref set during render.
 */
export function useWorkspaceRestore({
  workspaces,
  hasLoaded,
  connectWorkspace,
  listThreadsForWorkspace,
  onSessionReady,
}: UseWorkspaceRestoreOptions) {
  const syncedIds = useRef(new Set<string>());
  const inFlight = useRef(new Map<string, Promise<void>>());
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;

  const workspaceIdKey = useMemo(() => {
    const ids = [...new Set(workspaces.map((w) => w.id))];
    ids.sort();
    return ids.join("\0");
  }, [workspaces]);

  const ensureWorkspaceReady = useCallback(
    async (workspace: WorkspaceInfo) => {
      if (syncedIds.current.has(workspace.id)) {
        return;
      }
      const existing = inFlight.current.get(workspace.id);
      if (existing) {
        return existing;
      }
      const run = (async () => {
        try {
          if (!workspace.connected) {
            await connectWorkspace(workspace);
          }
          await listThreadsForWorkspace(workspace);
          syncedIds.current.add(workspace.id);
          onSessionReady?.(workspace.id);
        } catch {
          // Debug panel / thread list catch surface errors; allow retry
        } finally {
          inFlight.current.delete(workspace.id);
        }
      })();
      inFlight.current.set(workspace.id, run);
      return run;
    },
    [connectWorkspace, listThreadsForWorkspace, onSessionReady],
  );

  useEffect(() => {
    if (!hasLoaded) {
      return;
    }
    const list = workspacesRef.current;
    const valid = new Set(list.map((w) => w.id));
    for (const id of syncedIds.current) {
      if (!valid.has(id)) {
        syncedIds.current.delete(id);
      }
    }
    for (const workspace of list) {
      if (syncedIds.current.has(workspace.id)) {
        continue;
      }
      void ensureWorkspaceReady(workspace);
    }
  }, [ensureWorkspaceReady, hasLoaded, workspaceIdKey]);

  return { ensureWorkspaceReady };
}
