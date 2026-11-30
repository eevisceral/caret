import { describe, expect, it } from "vitest";
import {
  letterKeyFromWorkspaceName,
  pirateAgentFallbackLabel,
  pirateAgentIsFemale,
  pirateMapIdleGid,
  PIRATE_MAP_GID_FEMALE,
  PIRATE_MAP_GID_MALE_ALT,
  PIRATE_MAP_GID_MALE_REVIEW_POSE,
} from "./pirateAgentIdentity";

const base = {
  workspaceId: "ws-1",
  workspaceName: "caret",
};

describe("letterKeyFromWorkspaceName", () => {
  it("uses first Latin letter", () => {
    expect(letterKeyFromWorkspaceName("caret")).toBe("C");
    expect(letterKeyFromWorkspaceName("Archive")).toBe("A");
  });

  it("folds accents", () => {
    expect(letterKeyFromWorkspaceName("Éclair")).toBe("E");
  });

  it("returns X when no letter", () => {
    expect(letterKeyFromWorkspaceName("123")).toBe("X");
    expect(letterKeyFromWorkspaceName("")).toBe("X");
    expect(letterKeyFromWorkspaceName("   ")).toBe("X");
  });
});

describe("pirateAgentIdentity determinism", () => {
  it("is stable for same inputs", () => {
    const input = { ...base, threadId: "thread-a" };
    expect(pirateAgentFallbackLabel(input)).toBe(pirateAgentFallbackLabel(input));
    expect(pirateMapIdleGid(input)).toBe(pirateMapIdleGid(input));
    expect(pirateAgentIsFemale(input)).toBe(pirateAgentIsFemale(input));
  });

  it("can differ by threadId", () => {
    const a = pirateAgentFallbackLabel({ ...base, threadId: "thread-a" });
    const b = pirateAgentFallbackLabel({ ...base, threadId: "thread-b" });
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(0);
  });

  it("always uses an epithet or rank before the given name", () => {
    for (let i = 0; i < 24; i += 1) {
      const label = pirateAgentFallbackLabel({ ...base, threadId: `epithet-${i}` });
      expect(label.length).toBeGreaterThan(0);
      expect(label).toMatch(/\s/);
      const parts = label.replace(/…$/, "").trim().split(/\s+/);
      expect(parts.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("maps female to female idle gid", () => {
    let foundFemale = false;
    for (let i = 0; i < 30; i += 1) {
      const input = { ...base, threadId: `t-${i}` };
      if (pirateAgentIsFemale(input)) {
        expect(pirateMapIdleGid(input)).toBe(PIRATE_MAP_GID_FEMALE);
        foundFemale = true;
      }
    }
    expect(foundFemale).toBe(true);
  });

  it("maps male to 127 or 128", () => {
    let found127 = false;
    let found128 = false;
    for (let i = 0; i < 40; i += 1) {
      const input = { ...base, threadId: `m-${i}` };
      if (!pirateAgentIsFemale(input)) {
        const g = pirateMapIdleGid(input);
        expect([PIRATE_MAP_GID_MALE_REVIEW_POSE, PIRATE_MAP_GID_MALE_ALT]).toContain(g);
        if (g === PIRATE_MAP_GID_MALE_REVIEW_POSE) found127 = true;
        if (g === PIRATE_MAP_GID_MALE_ALT) found128 = true;
      }
    }
    expect(found127).toBe(true);
    expect(found128).toBe(true);
  });
});
