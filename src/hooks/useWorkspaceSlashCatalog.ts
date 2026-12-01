import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWorkspaceSlashCatalog } from "../services/tauri";
import type { DebugEntry, SlashCatalogItem, WorkspaceInfo } from "../types";

type UseWorkspaceSlashCatalogOptions = {
  activeWorkspace: WorkspaceInfo | null;
  onDebug?: (entry: DebugEntry) => void;
};

export function useWorkspaceSlashCatalog({
  activeWorkspace,
  onDebug,
}: UseWorkspaceSlashCatalogOptions) {
  const [items, setItems] = useState<SlashCatalogItem[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const latestWorkspaceIdRef = useRef<string | null>(null);
  const onDebugRef = useRef(onDebug);
  onDebugRef.current = onDebug;

  const workspaceId = activeWorkspace?.id ?? null;
  const isConnected = Boolean(activeWorkspace?.connected);
  latestWorkspaceIdRef.current = workspaceId;

  const loadCatalogForWorkspace = useCallback(async (fetchId: string) => {
    onDebugRef.current?.({
      id: `${Date.now()}-client-slash-catalog`,
      timestamp: Date.now(),
      source: "client",
      label: "workspace_slash_catalog",
      payload: { workspaceId: fetchId },
    });
    try {
      const response = await getWorkspaceSlashCatalog(fetchId);
      if (latestWorkspaceIdRef.current !== fetchId) {
        return;
      }
      onDebugRef.current?.({
        id: `${Date.now()}-server-slash-catalog`,
        timestamp: Date.now(),
        source: "server",
        label: "workspace_slash_catalog response",
        payload: { count: response.items.length },
      });
      setItems(response.items.filter((i) => i.id && i.label));
      setCatalogError(null);
    } catch (error) {
      if (latestWorkspaceIdRef.current !== fetchId) {
        return;
      }
      const text = error instanceof Error ? error.message : String(error);
      setItems([]);
      setCatalogError(text.trim() || "Could not load commands.");
      onDebugRef.current?.({
        id: `${Date.now()}-client-slash-catalog-error`,
        timestamp: Date.now(),
        source: "error",
        label: "workspace_slash_catalog error",
        payload: text,
      });
    }
  }, []);

  const refreshSlashCatalog = useCallback(async () => {
    if (!workspaceId || !isConnected) {
      return;
    }
    await loadCatalogForWorkspace(workspaceId);
  }, [isConnected, loadCatalogForWorkspace, workspaceId]);

  /** `workspaceId` + `isConnected` only — do not key off `onDebug` or changing callback identities. */
  useEffect(() => {
    if (!workspaceId || !isConnected) {
      setItems([]);
      setCatalogError(null);
      return;
    }
    void loadCatalogForWorkspace(workspaceId);
  }, [isConnected, loadCatalogForWorkspace, workspaceId]);

  const skillLabels = useMemo(
    () =>
      items
        .filter((i) => i.kind === "skill" && i.label)
        .map((i) => i.label),
    [items],
  );

  return {
    slashCatalog: items,
    slashCatalogError: catalogError,
    skillLabels,
    refreshSlashCatalog,
  };
}
