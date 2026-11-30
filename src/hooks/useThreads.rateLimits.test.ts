import { describe, expect, it } from "vitest";

import { extractRateLimitsPayload } from "./useThreads";

describe("extractRateLimitsPayload", () => {
  it("reads nested result.rateLimits payload", () => {
    const payload = extractRateLimitsPayload({
      result: {
        rateLimits: {
          primary: { usedPercent: 20 },
        },
      },
    });
    expect(payload).toEqual({
      primary: { usedPercent: 20 },
    });
  });

  it("returns null when backend explicitly reports unavailable", () => {
    const payload = extractRateLimitsPayload({
      result: {
        rateLimits: null,
        unavailable: true,
      },
    });
    expect(payload).toBeNull();
  });

  it("supports legacy snake_case payloads", () => {
    const payload = extractRateLimitsPayload({
      rate_limits: {
        primary: { used_percent: 88 },
      },
    });
    expect(payload).toEqual({
      primary: { used_percent: 88 },
    });
  });
});
