import { useCallback, useEffect, useRef, useState } from "react";
import { getWorkspaceFileIndex } from "../services/tauri";
import type { DebugEntry, WorkspaceFileIndexEntry, WorkspaceInfo } from "../types";

type UseWorkspaceFileIndexOptions = {
  activeWorkspace: WorkspaceInfo | null;
  onDebug?: (entry: DebugEntry) => void;
};

export function useWorkspaceFileIndex({
  activeWorkspace,
  onDebug,
}: UseWorkspaceFileIndexOptions) {
  const [files, setFiles] = useState<WorkspaceFileIndexEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Latest `activeWorkspace.id` from render; used to ignore stale async after workspace removal. */
  const latestWorkspaceIdRef = useRef<string | null>(null);
  const onDebugRef = useRef(onDebug);
  onDebugRef.current = onDebug;

  const workspaceId = activeWorkspace?.id ?? null;
  const isConnected = Boolean(activeWorkspace?.connected);
  latestWorkspaceIdRef.current = workspaceId;

  const loadFileIndexForWorkspace = useCallback(async (fetchId: string) => {
    setLoading(true);
    setLoadFailed(false);
    setLoadError(null);
    onDebugRef.current?.({
      id: `${Date.now()}-client-file-index`,
      timestamp: Date.now(),
      source: "client",
      label: "workspace_file_index",
      payload: { workspaceId: fetchId },
    });
    try {
      const response = await getWorkspaceFileIndex(fetchId);
      if (latestWorkspaceIdRef.current !== fetchId) {
        return;
      }
      onDebugRef.current?.({
        id: `${Date.now()}-server-file-index`,
        timestamp: Date.now(),
        source: "server",
        label: "workspace_file_index response",
        payload: { count: response.files.length, truncated: response.truncated },
      });
      setFiles(
        response.files
          .filter((f) => f.path && f.name)
          .sort((a, b) => a.path.localeCompare(b.path)),
      );
      setTruncated(response.truncated);
    } catch (error) {
      if (latestWorkspaceIdRef.current !== fetchId) {
        return;
      }
      const text = error instanceof Error ? error.message : String(error);
      setFiles([]);
      setTruncated(false);
      setLoadFailed(true);
      setLoadError(text.trim() || "Could not index workspace files.");
      onDebugRef.current?.({
        id: `${Date.now()}-client-file-index-error`,
        timestamp: Date.now(),
        source: "error",
        label: "workspace_file_index error",
        payload: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (latestWorkspaceIdRef.current === fetchId) {
        setLoading(false);
      }
    }
  }, []);

  const refreshFileIndex = useCallback(async () => {
    if (!workspaceId || !isConnected) {
      return;
    }
    await loadFileIndexForWorkspace(workspaceId);
  }, [isConnected, loadFileIndexForWorkspace, workspaceId]);

  useEffect(() => {
    if (!workspaceId || !isConnected) {
      setFiles([]);
      setTruncated(false);
      setLoading(false);
      setLoadFailed(false);
      setLoadError(null);
      return;
    }
    void loadFileIndexForWorkspace(workspaceId);
  }, [isConnected, loadFileIndexForWorkspace, workspaceId]);

  return {
    fileIndex: files,
    fileIndexTruncated: truncated,
    fileIndexLoading: loading,
    fileIndexLoadFailed: loadFailed,
    fileIndexError: loadError,
    refreshFileIndex,
  };
}
