import { describe, expect, it } from "vitest";
import {
  FEMALE_NAMES_BY_LETTER,
  MALE_NAMES_BY_LETTER,
  PIRATE_EPITHET_PREFIXES,
} from "./pirateAgentNameTables";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

describe("pirateAgentNameTables", () => {
  it("has 18 names per letter for each gender", () => {
    for (const L of LETTERS) {
      expect(FEMALE_NAMES_BY_LETTER[L]?.length).toBe(18);
      expect(MALE_NAMES_BY_LETTER[L]?.length).toBe(18);
    }
  });

  it("has no duplicate given names within each letter pool", () => {
    for (const L of LETTERS) {
      const f = FEMALE_NAMES_BY_LETTER[L]!;
      const m = MALE_NAMES_BY_LETTER[L]!;
      expect(new Set(f).size).toBe(f.length);
      expect(new Set(m).size).toBe(m.length);
    }
  });

  it("exposes a rich epithet list", () => {
    expect(PIRATE_EPITHET_PREFIXES.length).toBeGreaterThanOrEqual(45);
    expect(new Set(PIRATE_EPITHET_PREFIXES).size).toBe(PIRATE_EPITHET_PREFIXES.length);
  });
});
