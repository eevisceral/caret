// @vitest-environment jsdom

import { describe, expect, it, beforeEach } from "vitest";

import {
  DEBUG_STREAM_VERBOSE_STORAGE_KEY,
  isHighVolumeAppServerMethod,
  serverRoutinePayloadLooksLikeFailure,
  shouldPersistDebugEntry,
} from "./debugLogFilter";
import type { DebugEntry } from "../types";

describe("debugLogFilter", () => {
  beforeEach(() => {
    localStorage.removeItem(DEBUG_STREAM_VERBOSE_STORAGE_KEY);
  });

  it("treats stream delta and high-frequency account methods as high volume", () => {
    expect(isHighVolumeAppServerMethod("text-delta")).toBe(true);
    expect(isHighVolumeAppServerMethod("item/reasoning/textDelta")).toBe(true);
    expect(isHighVolumeAppServerMethod("thread/tokenUsage/updated")).toBe(true);
    expect(isHighVolumeAppServerMethod("account/rateLimits/updated")).toBe(true);
    expect(isHighVolumeAppServerMethod("turn/completed")).toBe(false);
    expect(isHighVolumeAppServerMethod("cursor/parseError")).toBe(false);
  });

  it("persists non-routine client and server entries by default", () => {
    const e = (partial: Partial<DebugEntry> & Pick<DebugEntry, "source">): DebugEntry => ({
      id: "1",
      timestamp: 0,
      label: "turn/start",
      ...partial,
    });
    expect(shouldPersistDebugEntry(e({ source: "client" }))).toBe(true);
    expect(shouldPersistDebugEntry(e({ source: "server", label: "other/response" }))).toBe(true);
    expect(shouldPersistDebugEntry(e({ source: "error" }))).toBe(true);
    expect(shouldPersistDebugEntry(e({ source: "stderr" }))).toBe(true);
  });

  it("drops routine IPC noise unless verbose localStorage flag is on", () => {
    const connect: DebugEntry = {
      id: "1",
      timestamp: 0,
      source: "client",
      label: "workspace/connect",
      payload: { workspaceId: "w", path: "/x" },
    };
    const connected: DebugEntry = {
      id: "2",
      timestamp: 0,
      source: "event",
      label: "connected",
      payload: {},
    };
    const listReq: DebugEntry = {
      id: "3",
      timestamp: 0,
      source: "client",
      label: "thread/list",
      payload: { workspaceId: "w" },
    };
    const listRes: DebugEntry = {
      id: "4",
      timestamp: 0,
      source: "server",
      label: "thread/list response",
      payload: { result: { data: [], nextCursor: null } },
    };
    expect(shouldPersistDebugEntry(connect)).toBe(false);
    expect(shouldPersistDebugEntry(connected)).toBe(false);
    expect(shouldPersistDebugEntry(listReq)).toBe(false);
    expect(shouldPersistDebugEntry(listRes)).toBe(false);

    localStorage.setItem(DEBUG_STREAM_VERBOSE_STORAGE_KEY, "1");
    expect(shouldPersistDebugEntry(connect)).toBe(true);
    expect(shouldPersistDebugEntry(listRes)).toBe(true);
  });

  it("keeps routine server responses when payload indicates an error", () => {
    const bad: DebugEntry = {
      id: "1",
      timestamp: 0,
      source: "server",
      label: "thread/list response",
      payload: { result: { error: "agent ls failed" } },
    };
    expect(shouldPersistDebugEntry(bad)).toBe(true);
    expect(serverRoutinePayloadLooksLikeFailure({ error: "x" })).toBe(true);
    expect(serverRoutinePayloadLooksLikeFailure({ result: { data: [] } })).toBe(false);
  });

  it("skips high-volume event lines when verbose flag is off", () => {
    const entry: DebugEntry = {
      id: "1",
      timestamp: 0,
      source: "event",
      label: "text-delta",
    };
    expect(shouldPersistDebugEntry(entry)).toBe(false);
  });
});
