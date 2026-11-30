import type { DebugEntry } from "../types";

export const DEBUG_STREAM_VERBOSE_STORAGE_KEY = "caret.debugStreamVerbose.v1";

/** Routine IPC / lifecycle — same toggle as stream verbose; avoids flooding the debug panel. */
const ROUTINE_CLIENT_LABELS = new Set([
  "workspace/connect",
  "thread/list",
  "account/rateLimits/read",
]);

const ROUTINE_SERVER_LABELS = new Set([
  "account/rateLimits/read response",
  "thread/list response",
]);

const ROUTINE_EVENT_LABELS = new Set(["connected"]);

/** Per-chunk stream lines — persisting all of them can freeze the UI and starve Tauri IPC. */
export function isHighVolumeAppServerMethod(label: string): boolean {
  const L = label.toLowerCase();
  if (L.includes("delta")) {
    return true;
  }
  if (L === "thread/tokenusage/updated") {
    return true;
  }
  if (L === "account/ratelimits/updated") {
    return true;
  }
  return false;
}

export function readDebugStreamVerboseFlag(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(DEBUG_STREAM_VERBOSE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** When filtering routine server responses, still surface hard failures. */
export function serverRoutinePayloadLooksLikeFailure(payload: unknown): boolean {
  if (payload == null || typeof payload !== "object") {
    return false;
  }
  const o = payload as Record<string, unknown>;
  if (typeof o.error === "string" && o.error.trim().length > 0) {
    return true;
  }
  if (o.error != null && typeof o.error === "object") {
    return true;
  }
  const result = o.result;
  if (result != null && typeof result === "object") {
    const r = result as Record<string, unknown>;
    if (typeof r.error === "string" && r.error.trim().length > 0) {
      return true;
    }
    if (r.error != null && typeof r.error === "object") {
      return true;
    }
  }
  return false;
}

export function shouldPersistDebugEntry(entry: DebugEntry): boolean {
  if (entry.source === "error" || entry.source === "stderr") {
    return true;
  }
  if (readDebugStreamVerboseFlag()) {
    return true;
  }
  if (entry.source === "client" && ROUTINE_CLIENT_LABELS.has(entry.label)) {
    return false;
  }
  if (entry.source === "server" && ROUTINE_SERVER_LABELS.has(entry.label)) {
    return serverRoutinePayloadLooksLikeFailure(entry.payload);
  }
  if (entry.source === "event" && ROUTINE_EVENT_LABELS.has(entry.label)) {
    return false;
  }
  if (entry.source === "client" || entry.source === "server") {
    return true;
  }
  if (entry.source === "event") {
    return !isHighVolumeAppServerMethod(entry.label);
  }
  return true;
}
