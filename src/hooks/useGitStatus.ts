import { useCallback, useEffect, useRef, useState } from "react";
import type { GitFileStatus, WorkspaceInfo } from "../types";
import { getGitStatus } from "../services/tauri";

type GitStatusState = {
  branchName: string;
  files: GitFileStatus[];
  totalAdditions: number;
  totalDeletions: number;
  ahead?: number;
  behind?: number;
  hasUpstream?: boolean;
  error: string | null;
};

const emptyStatus: GitStatusState = {
  branchName: "",
  files: [],
  totalAdditions: 0,
  totalDeletions: 0,
  ahead: 0,
  behind: 0,
  hasUpstream: false,
  error: null,
};

/**
 * Loads git working-tree status on workspace change, when the tree panel reopens, or when `refresh` is called.
 * Does not poll while the tree panel is closed (no background `getGitStatus` traffic).
 */
export function useGitStatus(
  activeWorkspace: WorkspaceInfo | null,
  treePanelOpen: boolean,
) {
  const [status, setStatus] = useState<GitStatusState>(emptyStatus);
  const requestIdRef = useRef(0);
  const workspaceIdRef = useRef<string | null>(activeWorkspace?.id ?? null);
  const workspaceId = activeWorkspace?.id ?? null;
  const treeSyncRef = useRef<{ id: string | null; treeOpen: boolean }>({
    id: null,
    treeOpen: false,
  });

  const refresh = useCallback(() => {
    if (!workspaceId) {
      setStatus(emptyStatus);
      return;
    }
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    return getGitStatus(workspaceId)
      .then((data) => {
        if (
          requestIdRef.current !== requestId ||
          workspaceIdRef.current !== workspaceId
        ) {
          return;
        }
        setStatus({ ...data, error: null });
      })
      .catch((err) => {
        console.error("Failed to load git status", err);
        if (
          requestIdRef.current !== requestId ||
          workspaceIdRef.current !== workspaceId
        ) {
          return;
        }
        setStatus({
          ...emptyStatus,
          branchName: "unknown",
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }, [workspaceId]);

  useEffect(() => {
    if (workspaceIdRef.current !== workspaceId) {
      workspaceIdRef.current = workspaceId;
      requestIdRef.current += 1;
      setStatus(emptyStatus);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      setStatus(emptyStatus);
      treeSyncRef.current = { id: null, treeOpen: false };
      return;
    }
    const prev = treeSyncRef.current;
    const idChanged = prev.id !== workspaceId;
    const treeBecameOpen = treePanelOpen && !prev.treeOpen;
    if (idChanged || treeBecameOpen) {
      void refresh()?.catch(() => {});
    }
    treeSyncRef.current = { id: workspaceId, treeOpen: treePanelOpen };
  }, [workspaceId, treePanelOpen, refresh]);

  return { status, refresh };
}
