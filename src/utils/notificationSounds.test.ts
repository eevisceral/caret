// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { DebugEntry } from "../types";
import {
  playNotificationSound,
  resetNotificationAudioContextForTests,
} from "./notificationSounds";

type MockAudioContextState = "running" | "suspended" | "closed";

async function waitFor(assertion: () => void, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      assertion();
      return;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  throw lastErr;
}

describe("playNotificationSound", () => {
  const originalAudioContext = window.AudioContext;
  const originalWebkitAudioContext = (
    window as typeof window & { webkitAudioContext?: typeof AudioContext }
  ).webkitAudioContext;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetNotificationAudioContextForTests();
  });

  afterEach(() => {
    resetNotificationAudioContextForTests();
    window.AudioContext = originalAudioContext;
    (
      window as typeof window & { webkitAudioContext?: typeof AudioContext }
    ).webkitAudioContext = originalWebkitAudioContext;
    globalThis.fetch = originalFetch;
  });

  function installAudioMocks(state: MockAudioContextState = "running") {
    const source = {
      buffer: null as AudioBuffer | null,
      connectCalls: 0,
      startCalls: 0,
      connect() {
        this.connectCalls += 1;
      },
      start() {
        this.startCalls += 1;
      },
    };
    const gainNode = {
      gain: { value: 0 },
      connectCalls: 0,
      connect() {
        this.connectCalls += 1;
      },
    };
    const decodeCalls: ArrayBuffer[] = [];
    const decodeAudioData = async (buf: ArrayBuffer) => {
      decodeCalls.push(buf);
      return {} as AudioBuffer;
    };
    let resumeCalls = 0;
    const resume = async () => {
      resumeCalls += 1;
    };

    class MockAudioContext {
      state = state;
      destination = {} as AudioNode;
      decodeAudioData = decodeAudioData;
      createBufferSource = () => source;
      createGain = () => gainNode;
      resume = resume;
    }

    window.AudioContext = MockAudioContext as unknown as typeof AudioContext;

    return {
      decodeAudioData,
      decodeCalls,
      gainNode,
      resumeCalls: () => resumeCalls,
      source,
    };
  }

  it("plays notification audio via Web Audio API", async () => {
    const { decodeCalls, gainNode, source } = installAudioMocks("running");
    const arrayBuffer = new ArrayBuffer(8);
    const fetchCalls: unknown[][] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, ...rest: unknown[]) => {
      fetchCalls.push([input, ...rest]);
      return {
        arrayBuffer: async () => arrayBuffer,
      } as Response;
    }) as unknown as typeof fetch;

    playNotificationSound("https://example.com/success.mp3", "success");

    await waitFor(() => {
      expect(source.startCalls).toBe(1);
    });

    expect(fetchCalls[0]?.[0]).toBe("https://example.com/success.mp3");
    expect(decodeCalls).toEqual([arrayBuffer]);
    expect(gainNode.gain.value).toBe(0.05);
  });

  it("logs debug information when fetch fails", async () => {
    installAudioMocks("running");
    const debugCalls: { label: string; payload: unknown }[] = [];
    const onDebug = (entry: DebugEntry) => {
      debugCalls.push({ label: entry.label, payload: entry.payload });
    };
    globalThis.fetch = (async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;

    playNotificationSound("https://example.com/fail.mp3", "error", onDebug);

    await waitFor(() => {
      expect(debugCalls.length).toBeGreaterThan(0);
    });

    expect(debugCalls[0]).toEqual(
      expect.objectContaining({
        label: "audio/error load/play error",
        payload: "network",
      }),
    );
  });

  it("attempts to resume suspended contexts before playback", async () => {
    const { resumeCalls, source } = installAudioMocks("suspended");
    globalThis.fetch = (async () => {
      return {
        arrayBuffer: async () => new ArrayBuffer(4),
      } as Response;
    }) as unknown as typeof fetch;

    playNotificationSound("https://example.com/test.mp3", "test");

    await waitFor(() => {
      expect(source.startCalls).toBe(1);
    });
    expect(resumeCalls()).toBe(1);
  });
});
