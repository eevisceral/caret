/**
 * Cloud agents HTTP client. UI is gated by `VITE_ENABLE_CLOUD_AGENTS`.
 * See docs/strategy/adr-cursor-shell-integration.md (Integration posture).
 * HTTP here targets Cursor cloud agents; local orchestration uses the `@cursor/sdk` Node sidecar.
 */
import type { AppSettings } from "../../types";

export type CloudAgentOptions = {
  apiKey: string;
  baseUrl?: string;
};

export type CloudAgentSource = {
  repository: string;
  ref: string;
};

/** Single agent in list/get responses (Cursor Cloud Agents API). */
export type CloudAgentRecord = {
  id: string;
  name?: string;
  status?: string;
  source?: { repository?: string; ref?: string };
  summary?: string;
  createdAt?: string;
  target?: {
    branchName?: string;
    url?: string;
    prUrl?: string;
  };
};

export type ListCloudAgentsResponse = {
  agents: CloudAgentRecord[];
  nextCursor?: string;
};

/** Optional query params for `GET /v0/agents` (e.g. pagination). */
export type ListCloudAgentsParams = {
  cursor?: string;
};

export type CloudAgentCreateInput = {
  /** Mapped to `prompt: { text }` in the request body. */
  promptText: string;
  source: CloudAgentSource;
  model?: string;
  target?: {
    autoCreatePr?: boolean;
    branchName?: string;
  };
  webhook?: string;
};

const DEFAULT_CLOUD_AGENTS_BASE_URL = "https://api.cursor.com";

function cloudAgentsBaseUrl(override?: string): string {
  return (override ?? DEFAULT_CLOUD_AGENTS_BASE_URL).replace(/\/+$/, "");
}

function cloudAgentsEnabledFromEnv(): boolean {
  return (
    import.meta.env.VITE_ENABLE_CLOUD_AGENTS === "1" ||
    import.meta.env.VITE_ENABLE_CLOUD_AGENTS === "true"
  );
}

/**
 * Reads cloud agent API options from merged app settings. Returns `null` when no API key is set.
 */
export function cloudAgentsFromAppSettings(
  appSettings: AppSettings | Record<string, unknown>,
): CloudAgentOptions | null {
  const key =
    "cursorCloudApiKey" in appSettings
      ? (appSettings as AppSettings).cursorCloudApiKey
      : (appSettings as Record<string, unknown>).cursorCloudApiKey;
  if (typeof key !== "string" || !key.trim()) {
    return null;
  }
  const rawBase =
    "cursorCloudAgentsBaseUrl" in appSettings
      ? (appSettings as AppSettings).cursorCloudAgentsBaseUrl
      : (appSettings as Record<string, unknown>).cursorCloudAgentsBaseUrl;
  const baseUrl =
    typeof rawBase === "string" && rawBase.trim().length > 0
      ? rawBase.trim().replace(/\/+$/, "")
      : undefined;
  return { apiKey: key.trim(), baseUrl };
}

function cloudAgentsHeaders(apiKey: string): HeadersInit {
  const token = btoa(`${apiKey}:`);
  return {
    Authorization: `Basic ${token}`,
    "Content-Type": "application/json",
  };
}

async function cloudAgentsFetch(
  path: string,
  options: CloudAgentOptions,
  init?: RequestInit,
): Promise<Response> {
  if (!cloudAgentsEnabledFromEnv()) {
    throw new Error("Cloud Agents API is disabled. Set VITE_ENABLE_CLOUD_AGENTS=1.");
  }
  if (!options.apiKey.trim()) {
    throw new Error("Cloud Agents API key is required.");
  }
  const response = await fetch(`${cloudAgentsBaseUrl(options.baseUrl)}${path}`, {
    ...init,
    headers: {
      ...cloudAgentsHeaders(options.apiKey),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Cloud Agents request failed (${response.status}): ${detail}`);
  }
  return response;
}

export function isCloudAgentsEnabled(): boolean {
  return cloudAgentsEnabledFromEnv();
}

function asListCloudAgentsResponse(data: unknown): ListCloudAgentsResponse {
  if (!data || typeof data !== "object") {
    return { agents: [] };
  }
  const agentsRaw = (data as { agents?: unknown }).agents;
  const agents = Array.isArray(agentsRaw)
    ? agentsRaw.filter((a): a is CloudAgentRecord => {
        return (
          !!a &&
          typeof a === "object" &&
          "id" in a &&
          typeof (a as { id?: unknown }).id === "string"
        );
      })
    : [];
  const next =
    (data as { nextCursor?: unknown }).nextCursor != null &&
    typeof (data as { nextCursor?: unknown }).nextCursor === "string"
      ? (data as { nextCursor: string }).nextCursor
      : undefined;
  return { agents, nextCursor: next };
}

export async function listCloudAgents(
  options: CloudAgentOptions,
  params?: ListCloudAgentsParams,
): Promise<ListCloudAgentsResponse> {
  const qs =
    params?.cursor != null && params.cursor !== ""
      ? `?cursor=${encodeURIComponent(params.cursor)}`
      : "";
  const response = await cloudAgentsFetch(`/v0/agents${qs}`, options, { method: "GET" });
  const data: unknown = await response.json();
  return asListCloudAgentsResponse(data);
}

export async function createCloudAgent(
  input: CloudAgentCreateInput,
  options: CloudAgentOptions,
): Promise<CloudAgentRecord> {
  const body: Record<string, unknown> = {
    prompt: { text: input.promptText.trim() },
    source: input.source,
  };
  if (input.model?.trim()) {
    body.model = input.model.trim();
  }
  if (input.target && Object.keys(input.target).length > 0) {
    body.target = input.target;
  }
  if (input.webhook?.trim()) {
    body.webhook = input.webhook.trim();
  }
  const response = await cloudAgentsFetch("/v0/agents", options, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json();
  if (
    data &&
    typeof data === "object" &&
    "id" in data &&
    typeof (data as { id: unknown }).id === "string"
  ) {
    return data as CloudAgentRecord;
  }
  throw new Error("Cloud Agents create returned an unexpected payload.");
}

export async function getCloudAgent(
  agentId: string,
  options: CloudAgentOptions,
): Promise<CloudAgentRecord> {
  const response = await cloudAgentsFetch(`/v0/agents/${encodeURIComponent(agentId)}`, options, {
    method: "GET",
  });
  const data: unknown = await response.json();
  if (
    data &&
    typeof data === "object" &&
    "id" in data &&
    typeof (data as { id: unknown }).id === "string"
  ) {
    return data as CloudAgentRecord;
  }
  throw new Error("Cloud Agents get returned an unexpected payload.");
}

export async function stopCloudAgent(
  agentId: string,
  options: CloudAgentOptions,
): Promise<Record<string, unknown>> {
  const response = await cloudAgentsFetch(
    `/v0/agents/${encodeURIComponent(agentId)}/stop`,
    options,
    {
      method: "POST",
    },
  );
  const text = await response.text();
  if (!text.trim()) {
    return {};
  }
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
