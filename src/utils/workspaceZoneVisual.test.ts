import { describe, expect, it } from "vitest";
import { hashWorkspaceId, zoneDeckStyleVariables } from "./workspaceZoneVisual";

describe("workspaceZoneVisual", () => {
  it("hashWorkspaceId is stable for the same id", () => {
    expect(hashWorkspaceId("ws-a")).toBe(hashWorkspaceId("ws-a"));
  });

  it("hashWorkspaceId differs for different ids (almost always)", () => {
    expect(hashWorkspaceId("ws-a")).not.toBe(hashWorkspaceId("ws-b"));
  });

  it("zoneDeckStyleVariables sets phase custom properties", () => {
    const s = zoneDeckStyleVariables("proj-1") as Record<string, string>;
    expect(s["--cc-zone-hatch-phase-x"]).toMatch(/^\d+px$/);
    expect(s["--cc-zone-hatch-phase-y"]).toMatch(/^\d+px$/);
  });
});
