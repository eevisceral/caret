import type { AppServerEvent } from "../types";

export const SUPPORTED_APP_SERVER_METHODS = [
  "app/list/updated",
  "account/login/completed",
  "account/rateLimits/updated",
  "account/updated",
  "codex/backgroundThread",
  "codex/event/skills_update_available",
  "thread-remap",
  "connected",
  "runtime-disconnected",
  "cursor/event/skills_update_available",
  "cursor/parseError",
  "cursor/streamUnknown",
  "cursor/stderr",
  "error",
  "hook/completed",
  "hook/started",
  "text-delta",
  "item/commandExecution/outputDelta",
  "item/commandExecution/terminalInteraction",
  "item/completed",
  "item/fileChange/outputDelta",
  "item/plan/delta",
  "item/permissions/requestApproval",
  "item/reasoning/summaryPartAdded",
  "thinking-delta",
  "item/reasoning/textDelta",
  "item/started",
  "tool-completed",
  "tool-started",
  "item/tool/requestUserInput",
  "item/userMessage",
  "thread/archived",
  "thread/closed",
  "thread/name/updated",
  "thread/status/changed",
  "thread/started",
  "thread/tokenUsage/updated",
  "thread/unarchived",
  "turn-completed",
  "turn/diff/updated",
  "turn/plan/updated",
  "turn-started",
] as const;

export type SupportedAppServerMethod = (typeof SUPPORTED_APP_SERVER_METHODS)[number];

export const METHODS_HANDLED_OUTSIDE_USE_APP_SERVER_EVENTS = [
  "app/list/updated",
  "codex/event/skills_update_available",
  "cursor/event/skills_update_available",
] as const satisfies readonly SupportedAppServerMethod[];

/** App-server methods handled by the subscription router (see `useAppServerEvents` in hooks). */
export const METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS = [
  "account/login/completed",
  "account/rateLimits/updated",
  "account/updated",
  "codex/backgroundThread",
  "connected",
  "runtime-disconnected",
  "thread-remap",
  "cursor/parseError",
  "cursor/streamUnknown",
  "cursor/stderr",
  "error",
  "hook/completed",
  "hook/started",
  "text-delta",
  "item/commandExecution/outputDelta",
  "item/commandExecution/terminalInteraction",
  "item/completed",
  "item/fileChange/outputDelta",
  "item/plan/delta",
  "item/permissions/requestApproval",
  "item/reasoning/summaryPartAdded",
  "thinking-delta",
  "item/reasoning/textDelta",
  "item/started",
  "tool-completed",
  "tool-started",
  "item/tool/requestUserInput",
  "item/userMessage",
  "thread/archived",
  "thread/closed",
  "thread/name/updated",
  "thread/status/changed",
  "thread/started",
  "thread/tokenUsage/updated",
  "thread/unarchived",
  "turn-completed",
  "turn/diff/updated",
  "turn/plan/updated",
  "turn-started",
] as const satisfies readonly SupportedAppServerMethod[];

/**
 * Every `method` string with a dedicated `if (method === "...")` branch in
 * `useAppServerEvents` (not pattern-based routing like `*requestApproval`).
 */
export const APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH = [
  "account/rateLimits/updated",
  "connected",
  "runtime-disconnected",
  "thread-remap",
  "text-delta",
  "item/commandExecution/outputDelta",
  "item/completed",
  "item/fileChange/outputDelta",
  "thinking-delta",
  "item/reasoning/textDelta",
  "item/started",
  "tool-completed",
  "tool-started",
  "item/userMessage",
  "thread/tokenUsage/updated",
  "turn-completed",
  "turn/diff/updated",
  "turn/plan/updated",
  "turn-started",
] as const satisfies readonly SupportedAppServerMethod[];

const APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH_SET = new Set<string>(
  APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH,
);

/** Routed in `useAppServerEvents` but without a dedicated `method ===` branch (passthrough / other handling). */
export const APP_SERVER_EVENT_ROUTER_PASSTHROUGH_METHODS = [
  ...METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS,
]
  .filter((m) => !APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH_SET.has(m))
  .sort() as readonly SupportedAppServerMethod[];

const SUPPORTED_METHOD_SET = new Set<string>(SUPPORTED_APP_SERVER_METHODS);

function getAppServerMessageObject(
  event: AppServerEvent,
): Record<string, unknown> | null {
  if (!event || typeof event !== "object") {
    return null;
  }
  const message = (event as { message?: unknown }).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return null;
  }
  return message as Record<string, unknown>;
}

export function getAppServerRawMethod(event: AppServerEvent): string | null {
  const message = getAppServerMessageObject(event);
  if (!message) {
    return null;
  }
  const method = message.method;
  if (typeof method !== "string") {
    return null;
  }
  const trimmed = method.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isSupportedAppServerMethod(
  method: string,
): method is SupportedAppServerMethod {
  return SUPPORTED_METHOD_SET.has(method);
}

export function getAppServerParams(event: AppServerEvent): Record<string, unknown> {
  const message = getAppServerMessageObject(event);
  if (!message) {
    return {};
  }
  const params = message.params;
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return {};
  }
  return params as Record<string, unknown>;
}

export function getAppServerRequestId(event: AppServerEvent): string | number | null {
  const message = getAppServerMessageObject(event);
  if (!message) {
    return null;
  }
  const requestId = message.id;
  if (typeof requestId === "number" || typeof requestId === "string") {
    return requestId;
  }
  return null;
}

export function isApprovalRequestMethod(method: string): boolean {
  return method.endsWith("requestApproval");
}

/**
 * Normalizes app-server JSON-RPC `id` for approval requests.
 * All-digit strings coerce to integer when `Number.isSafeInteger`; otherwise the string is kept.
 * Non-finite or non–safe-integer numbers yield null.
 */
export function normalizeApprovalRequestId(
  id: string | number | null | undefined,
): string | number | null {
  if (id == null) {
    return null;
  }
  if (typeof id === "number") {
    return Number.isSafeInteger(id) ? id : null;
  }
  if (typeof id !== "string") {
    return null;
  }
  const trimmed = id.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isSafeInteger(n) ? n : trimmed;
  }
  return trimmed;
}

const SKILLS_UPDATE_AVAILABLE_METHODS = new Set<string>([
  "codex/event/skills_update_available",
  "cursor/event/skills_update_available",
]);

export function isSkillsUpdateAvailableEvent(event: AppServerEvent): boolean {
  const method = getAppServerRawMethod(event);
  return method != null && SKILLS_UPDATE_AVAILABLE_METHODS.has(method);
}

export function isAppListUpdatedEvent(event: AppServerEvent): boolean {
  return getAppServerRawMethod(event) === "app/list/updated";
}
