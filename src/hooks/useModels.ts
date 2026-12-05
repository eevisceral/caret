import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DebugEntry, ModelOption, WorkspaceInfo } from "../types";
import { checkAuthStatus, getModelList, loginAgent } from "../services/tauri";
import { pickComposerModelId } from "./composerModelPick";

type UseModelsOptions = {
  activeWorkspace: WorkspaceInfo | null;
  onDebug?: (entry: DebugEntry) => void;
  /** From app settings (`lastComposerModelId`); applied when list loads or selection is stale. */
  savedComposerModelId?: string | null;
};

export function useModels({
  activeWorkspace,
  onDebug,
  savedComposerModelId = null,
}: UseModelsOptions) {
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const lastFetchedWorkspaceId = useRef<string | null>(null);
  const previousWorkspaceId = useRef<string | null>(null);
  const authAttemptedWorkspaceIds = useRef<Set<string>>(new Set());
  const inFlight = useRef<{ workspaceId: string } | null>(null);
  const latestWorkspaceIdRef = useRef<string | null>(null);
  const [authFailureMessage, setAuthFailureMessage] = useState<string | null>(
    null,
  );
  const onDebugRef = useRef(onDebug);
  onDebugRef.current = onDebug;

  const workspaceId = activeWorkspace?.id ?? null;
  latestWorkspaceIdRef.current = workspaceId;

  const selectedModel = useMemo(
    () => models.find((model) => model.id === selectedModelId) ?? null,
    [models, selectedModelId],
  );

  const refreshModels = useCallback(async (credentialChanged = false) => {
    if (!workspaceId || (!credentialChanged && inFlight.current?.workspaceId === workspaceId)) {
      return;
    }
    const request = { workspaceId };
    inFlight.current = request;
    const isCurrent = () => inFlight.current === request && latestWorkspaceIdRef.current === workspaceId;
    if (credentialChanged) {
      setModels([]);
      setAuthFailureMessage(null);
      authAttemptedWorkspaceIds.current.delete(workspaceId);
    }
    onDebugRef.current?.({
      id: `${Date.now()}-client-model-list`,
      timestamp: Date.now(),
      source: "client",
      label: "model/list",
      payload: { workspaceId },
    });
    let authFailure: string | null = null;
    try {
      const fetchModelOptions = async (): Promise<ModelOption[]> => {
        const response = await getModelList(workspaceId);
        if (!isCurrent()) {
          return [];
        }
        onDebugRef.current?.({
          id: `${Date.now()}-server-model-list`,
          timestamp: Date.now(),
          source: "server",
          label: "model/list response",
          payload: response,
        });
        // Handle both formats: { result: { data: [...] } } and { models: [...] }
        const rawData = response.result?.data ?? response.data ?? response.models ?? [];
        const dataArray = Array.isArray(rawData) ? rawData : [];
        return dataArray.map((item: any) => ({
          id: String(item.id ?? item.model ?? ""),
          model: String(item.model ?? item.id ?? ""),
          displayName: String(item.displayName ?? item.display_name ?? item.model ?? ""),
          description: String(item.description ?? ""),
          supportedReasoningEfforts: Array.isArray(item.supportedReasoningEfforts)
            ? item.supportedReasoningEfforts
            : Array.isArray(item.supported_reasoning_efforts)
              ? item.supported_reasoning_efforts.map((effort: any) => ({
                  reasoningEffort: String(
                    effort.reasoningEffort ?? effort.reasoning_effort ?? "",
                  ),
                  description: String(effort.description ?? ""),
                }))
              : [],
          defaultReasoningEffort: String(
            item.defaultReasoningEffort ?? item.default_reasoning_effort ?? "",
          ),
          isDefault: Boolean(item.isDefault ?? item.is_default ?? false),
        }));
      };

      let data = await fetchModelOptions();
      if (!isCurrent()) {
        return;
      }

      // If models are empty, try one automatic auth bootstrap per workspace selection.
      if (data.length === 0 && !authAttemptedWorkspaceIds.current.has(workspaceId)) {
        authAttemptedWorkspaceIds.current.add(workspaceId);
        try {
          const status = await checkAuthStatus(activeWorkspace?.cursor_bin ?? null);
          if (!status.authenticated) {
            onDebugRef.current?.({
              id: `${Date.now()}-client-model-auth-bootstrap`,
              timestamp: Date.now(),
              source: "client",
              label: "model/auth bootstrap",
              payload: { workspaceId },
            });
            const login = await loginAgent(activeWorkspace?.cursor_bin ?? null);
            onDebugRef.current?.({
              id: `${Date.now()}-server-model-auth-bootstrap`,
              timestamp: Date.now(),
              source: "server",
              label: "model/auth bootstrap response",
              payload: login,
            });
            if (login.success) {
              data = await fetchModelOptions();
            } else {
              authFailure =
                login.message?.trim() || "Cursor sign-in was not successful. Check CURSOR_API_KEY.";
            }
          }
        } catch (authError) {
          if (!isCurrent()) {
            return;
          }
          authFailure =
            authError instanceof Error ? authError.message : String(authError);
          onDebugRef.current?.({
            id: `${Date.now()}-client-model-auth-bootstrap-error`,
            timestamp: Date.now(),
            source: "error",
            label: "model/auth bootstrap error",
            payload: authError instanceof Error ? authError.message : String(authError),
          });
        }
      }

      if (!isCurrent()) {
        return;
      }

      if (data.length === 0 && workspaceId && !authFailure) {
        try {
          await checkAuthStatus(activeWorkspace?.cursor_bin ?? null);
        } catch (e) {
          authFailure = e instanceof Error ? e.message : String(e);
        }
      }
      if (!isCurrent()) {
        return;
      }
      if (data.length > 0) {
        authFailure = null;
      }
      setAuthFailureMessage(authFailure);
      setModels(data);
      lastFetchedWorkspaceId.current = workspaceId;
      setSelectedModelId((prev) =>
        pickComposerModelId(data, prev, savedComposerModelId ?? null),
      );
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      const text = error instanceof Error ? error.message : String(error);
      setAuthFailureMessage(text.trim() || "Could not load models.");
      onDebugRef.current?.({
        id: `${Date.now()}-client-model-list-error`,
        timestamp: Date.now(),
        source: "error",
        label: "model/list error",
        payload: text,
      });
    } finally {
      if (inFlight.current === request) {
        inFlight.current = null;
      }
    }
  }, [activeWorkspace?.cursor_bin, savedComposerModelId, workspaceId]);

  useEffect(() => {
    if (previousWorkspaceId.current === workspaceId) {
      return;
    }
    setAuthFailureMessage(null);
    previousWorkspaceId.current = workspaceId;
    if (!workspaceId) {
      return;
    }
    authAttemptedWorkspaceIds.current.delete(workspaceId);
  }, [workspaceId]);

  /** One automatic fetch per workspace; `onDebug` is read via ref so this effect does not re-run from logger churn. */
  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    if (lastFetchedWorkspaceId.current === workspaceId) {
      return;
    }
    void refreshModels();
  }, [refreshModels, workspaceId]);

  /** Reconcile model id when the list or saved default changes, without re-listing. */
  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    if (lastFetchedWorkspaceId.current !== workspaceId) {
      return;
    }
    if (models.length === 0) {
      return;
    }
    setSelectedModelId((prev) =>
      pickComposerModelId(models, prev, savedComposerModelId ?? null),
    );
  }, [models, savedComposerModelId, workspaceId]);

  return {
    models,
    selectedModel,
    selectedModelId,
    setSelectedModelId,
    refreshModels,
    authFailureMessage,
  };
}
