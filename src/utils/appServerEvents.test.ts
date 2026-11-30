import { describe, expect, it } from "vitest";
import type { AppServerEvent } from "../types";
import {
  APP_SERVER_EVENT_ROUTER_PASSTHROUGH_METHODS,
  APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH,
  METHODS_HANDLED_OUTSIDE_USE_APP_SERVER_EVENTS,
  METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS,
  SUPPORTED_APP_SERVER_METHODS,
  getAppServerParams,
  getAppServerRawMethod,
  getAppServerRequestId,
  isApprovalRequestMethod,
  isAppListUpdatedEvent,
  isSkillsUpdateAvailableEvent,
  isSupportedAppServerMethod,
  normalizeApprovalRequestId,
} from "./appServerEvents";

function makeEvent(message: Record<string, unknown>): AppServerEvent {
  return {
    workspace_id: "ws-1",
    message,
  };
}

describe("appServerEvents", () => {
  it("extracts method and params safely", () => {
    const event = makeEvent({
      method: " turn-started ",
      params: { threadId: "thread-1" },
      id: 7,
    });

    expect(getAppServerRawMethod(event)).toBe("turn-started");
    expect(getAppServerParams(event)).toEqual({ threadId: "thread-1" });
    expect(getAppServerRequestId(event)).toBe(7);
  });

  it("checks supported method and approval requests", () => {
    expect(isSupportedAppServerMethod("turn-started")).toBe(true);
    expect(isSupportedAppServerMethod("hook/started")).toBe(true);
    expect(isSupportedAppServerMethod("unknown/method")).toBe(false);
    expect(isSupportedAppServerMethod("connected")).toBe(true);
    expect(isSupportedAppServerMethod("cursor/stderr")).toBe(true);
    expect(isSupportedAppServerMethod("cursor/parseError")).toBe(true);
    expect(isSupportedAppServerMethod("item/userMessage")).toBe(true);
    expect(isSupportedAppServerMethod("tool-started")).toBe(true);
    expect(isSupportedAppServerMethod("tool-completed")).toBe(true);
    expect(isSupportedAppServerMethod("item/permissions/requestApproval")).toBe(true);
    expect(isApprovalRequestMethod("item/permissions/requestApproval")).toBe(true);
    expect(isApprovalRequestMethod("workspace/requestApproval")).toBe(true);
    expect(isApprovalRequestMethod("workspace/request")).toBe(false);
  });

  it("matches skills update for codex and cursor method names", () => {
    const codexEvent = makeEvent({
      method: "codex/event/skills_update_available",
      params: {},
    });
    const cursorEvent = makeEvent({
      method: "cursor/event/skills_update_available",
      params: {},
    });
    const nonCanonicalMethod = makeEvent({
      method: "skills/updateAvailable",
      params: {},
    });

    expect(isSkillsUpdateAvailableEvent(codexEvent)).toBe(true);
    expect(isSkillsUpdateAvailableEvent(cursorEvent)).toBe(true);
    expect(isSkillsUpdateAvailableEvent(nonCanonicalMethod)).toBe(false);
  });

  it("matches canonical app list update event method only", () => {
    const canonicalEvent = makeEvent({
      method: "app/list/updated",
      params: { data: [] },
    });
    const nonCanonicalMethod = makeEvent({
      method: "app/listUpdated",
      params: { data: [] },
    });

    expect(isAppListUpdatedEvent(canonicalEvent)).toBe(true);
    expect(isAppListUpdatedEvent(nonCanonicalMethod)).toBe(false);
  });

  it("gracefully handles malformed event payloads", () => {
    const missingMessage = { workspace_id: "ws-1" } as unknown as AppServerEvent;
    const nonObjectMessage = {
      workspace_id: "ws-1",
      message: "oops",
    } as unknown as AppServerEvent;
    const arrayMessage = { workspace_id: "ws-1", message: [] } as unknown as AppServerEvent;

    expect(getAppServerRawMethod(missingMessage)).toBeNull();
    expect(getAppServerRawMethod(nonObjectMessage)).toBeNull();
    expect(getAppServerRawMethod(arrayMessage)).toBeNull();

    expect(getAppServerParams(missingMessage)).toEqual({});
    expect(getAppServerParams(nonObjectMessage)).toEqual({});
    expect(getAppServerParams(arrayMessage)).toEqual({});

    expect(getAppServerRequestId(missingMessage)).toBeNull();
    expect(getAppServerRequestId(nonObjectMessage)).toBeNull();
    expect(getAppServerRequestId(arrayMessage)).toBeNull();
  });

  it("keeps supported methods aligned with useAppServerEvents routing", () => {
    const methodsHandledOutsideHook = new Set<string>(
      METHODS_HANDLED_OUTSIDE_USE_APP_SERVER_EVENTS,
    );
    const supportedHandledInHook = new Set(
      SUPPORTED_APP_SERVER_METHODS.filter((method) => !methodsHandledOutsideHook.has(method)),
    );

    expect([...METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS].sort()).toEqual(
      [...supportedHandledInHook].sort(),
    );
  });

  /**
   * `*requestApproval` methods match `isApprovalRequestMethod` and are routed in the hook by
   * pattern, not equality; they are intentionally omitted from `SUPPORTED_APP_SERVER_METHODS`
   * and need not be listed there.
   */
  it("partitions routed hook methods into explicit if-branches vs passthrough", () => {
    const routed = new Set<string>(METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS);
    const explicit = new Set<string>(APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH);
    const passthrough = new Set<string>(APP_SERVER_EVENT_ROUTER_PASSTHROUGH_METHODS);

    for (const m of explicit) {
      expect(routed.has(m)).toBe(true);
    }

    expect([...explicit].every((m) => !passthrough.has(m))).toBe(true);

    const union = new Set<string>([...explicit, ...passthrough]);
    expect([...union].sort()).toEqual([...routed].sort());
  });

  it("normalizes approval request ids", () => {
    expect(normalizeApprovalRequestId(42)).toBe(42);
    expect(normalizeApprovalRequestId(1.5)).toBeNull();
    expect(normalizeApprovalRequestId(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(normalizeApprovalRequestId(" 7 ")).toBe(7);
    expect(normalizeApprovalRequestId("9007199254740992")).toBe("9007199254740992");
    expect(normalizeApprovalRequestId("req-1")).toBe("req-1");
    expect(normalizeApprovalRequestId("")).toBeNull();
    expect(normalizeApprovalRequestId("   ")).toBeNull();
    expect(normalizeApprovalRequestId(null)).toBeNull();
    expect(normalizeApprovalRequestId(undefined)).toBeNull();
  });
});
