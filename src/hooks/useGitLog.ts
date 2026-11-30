import { useCallback, useEffect, useRef, useState } from "react";
import type { GitLogEntry, WorkspaceInfo } from "../types";
import { getGitLog } from "../services/tauri";
import { mergeGitLogEntries } from "../utils/gitLogMerge";

/** First paint in History: small payload. */
const INITIAL_LOG_PAGE = 18;
/** Later pages: slightly larger to reduce round-trips while scrolling. */
const LOG_PAGE_SIZE = 40;

type GitLogState = {
  entries: GitLogEntry[];
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  error: string | null;
};

const emptyState: GitLogState = {
  entries: [],
  hasMore: false,
  isLoading: false,
  isLoadingMore: false,
  error: null,
};

export function useGitLog(
  activeWorkspace: WorkspaceInfo | null,
  enabled: boolean,
) {
  const [state, setState] = useState<GitLogState>(emptyState);
  const activeWorkspaceId = activeWorkspace?.id ?? null;

  /** Read latest flags / entry count in async `loadMore` (avoids stale closures). */
  const stateRef = useRef(state);
  stateRef.current = state;
  const requestIdRef = useRef(0);
  const loadMoreSeqRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);
  const workspaceIdRef = useRef<string | null>(activeWorkspace?.id ?? null);

  /**
   * Loads page 0. Stable identity — the auto-fetch effect must not depend on a callback that
   * changes when the workspace object is recreated (same id), or every re-render cancels the request.
   */
  const startInitialPage = useCallback((requestId: number, workspaceId: string) => {
    loadMoreSeqRef.current += 1;
    loadMoreInFlightRef.current = false;
    setState({
      ...emptyState,
      isLoading: true,
      error: null,
    });
    void getGitLog(workspaceId, { limit: INITIAL_LOG_PAGE, skip: 0 })
      .then((response) => {
        if (requestIdRef.current !== requestId || workspaceIdRef.current !== workspaceId) {
          return;
        }
        setState({
          entries: response.entries,
          hasMore: response.hasMore,
          isLoading: false,
          isLoadingMore: false,
          error: null,
        });
      })
      .catch((error) => {
        console.error("Failed to load git log", error);
        if (requestIdRef.current !== requestId || workspaceIdRef.current !== workspaceId) {
          return;
        }
        setState({
          ...emptyState,
          isLoading: false,
          isLoadingMore: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }, []);

  const refresh = useCallback(() => {
    if (!activeWorkspaceId) {
      setState(emptyState);
      return;
    }
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    startInitialPage(requestId, activeWorkspaceId);
  }, [activeWorkspaceId, startInitialPage]);

  const loadMore = useCallback(() => {
    if (!activeWorkspaceId) {
      return;
    }
    if (loadMoreInFlightRef.current) {
      return;
    }
    const workspaceId = activeWorkspaceId;
    const s = stateRef.current;
    if (!s.hasMore || s.isLoadingMore || s.isLoading) {
      return;
    }
    loadMoreInFlightRef.current = true;
    loadMoreSeqRef.current += 1;
    const seq = loadMoreSeqRef.current;
    const skip = s.entries.length;
    setState((prev) => {
      if (!prev.hasMore || prev.isLoadingMore || prev.isLoading) {
        return prev;
      }
      return { ...prev, isLoadingMore: true, error: null };
    });
    void (async () => {
      try {
        const response = await getGitLog(workspaceId, { limit: LOG_PAGE_SIZE, skip });
        if (loadMoreSeqRef.current !== seq || workspaceIdRef.current !== workspaceId) {
          loadMoreInFlightRef.current = false;
          return;
        }
        setState((prev) => {
          if (loadMoreSeqRef.current !== seq || workspaceIdRef.current !== workspaceId) {
            return prev;
          }
          return {
            ...prev,
            entries: mergeGitLogEntries(prev.entries, response.entries),
            hasMore: response.hasMore,
            isLoadingMore: false,
            error: null,
          };
        });
        loadMoreInFlightRef.current = false;
      } catch (error) {
        console.error("Failed to load more git log", error);
        if (loadMoreSeqRef.current !== seq || workspaceIdRef.current !== workspaceId) {
          loadMoreInFlightRef.current = false;
          return;
        }
        setState((prev) => ({
          ...prev,
          isLoadingMore: false,
          error: error instanceof Error ? error.message : String(error),
        }));
        loadMoreInFlightRef.current = false;
      }
    })();
  }, [activeWorkspaceId]);

  useEffect(() => {
    const workspaceId = activeWorkspace?.id ?? null;
    if (workspaceIdRef.current !== workspaceId) {
      workspaceIdRef.current = workspaceId;
      requestIdRef.current += 1;
      loadMoreSeqRef.current += 1;
      loadMoreInFlightRef.current = false;
      setState(emptyState);
    }
  }, [activeWorkspace?.id]);

  useEffect(() => {
    if (!enabled) {
      requestIdRef.current += 1;
      return;
    }
    if (!activeWorkspaceId) {
      return;
    }
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    startInitialPage(requestId, activeWorkspaceId);
  }, [activeWorkspaceId, enabled, startInitialPage]);

  return {
    entries: state.entries,
    hasMore: state.hasMore,
    isLoading: state.isLoading,
    isLoadingMore: state.isLoadingMore,
    error: state.error,
    refresh,
    loadMore,
  };
}
