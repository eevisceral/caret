import { describe, expect, it } from "vitest";

import { cloudAgentsFromAppSettings } from "./cloudAgents";

describe("cloudAgentsFromAppSettings", () => {
  it("returns null when API key is missing or empty", () => {
    expect(cloudAgentsFromAppSettings({ cursorCloudApiKey: null })).toBeNull();
    expect(cloudAgentsFromAppSettings({ cursorCloudApiKey: "" })).toBeNull();
    expect(cloudAgentsFromAppSettings({ cursorCloudApiKey: "   " })).toBeNull();
  });

  it("returns apiKey and optional baseUrl", () => {
    expect(
      cloudAgentsFromAppSettings({
        cursorCloudApiKey: "  sk-test  ",
        cursorCloudAgentsBaseUrl: " https://example.com/ ",
      }),
    ).toEqual({
      apiKey: "sk-test",
      baseUrl: "https://example.com",
    });
  });

  it("omits baseUrl when empty", () => {
    expect(
      cloudAgentsFromAppSettings({
        cursorCloudApiKey: "k",
        cursorCloudAgentsBaseUrl: null,
      }),
    ).toEqual({ apiKey: "k" });
  });
});
