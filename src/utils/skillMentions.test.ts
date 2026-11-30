import { describe, expect, it } from "vitest";
import type { SlashCatalogItem } from "../types";
import {
  filterSlashCatalog,
  filterSkillsForSlashQuery,
  getSlashCompletion,
  normalizeSlashSkillMentions,
} from "./skillMentions";

const SKILL_NAMES = ["frontend-engineering", "python-best-practices"];
const SKILLS = SKILL_NAMES.map((name) => ({ name }));

const CATALOG: SlashCatalogItem[] = [
  {
    kind: "skill",
    id: "skill:a",
    label: "frontend-engineering",
    insertText: "$frontend-engineering",
  },
  {
    kind: "command",
    id: "cmd:b",
    label: "react",
    description: "React help",
    insertText: "/react",
  },
  {
    kind: "rule",
    id: "rule:c",
    label: "typescript",
    insertText: "@.cursor/rules/typescript.mdc",
    relativePath: ".cursor/rules/typescript.mdc",
  },
];

describe("normalizeSlashSkillMentions", () => {
  it("rewrites known /slug tokens to $slug", () => {
    expect(
      normalizeSlashSkillMentions("run /frontend-engineering on this", SKILL_NAMES),
    ).toBe("run $frontend-engineering on this");
  });

  it("accepts a Set of skill names", () => {
    expect(
      normalizeSlashSkillMentions("run /frontend-engineering ok", new Set(["frontend-engineering"])),
    ).toBe("run $frontend-engineering ok");
  });

  it("leaves unknown slugs unchanged", () => {
    expect(normalizeSlashSkillMentions("see /unknown-skill ok", SKILL_NAMES)).toBe(
      "see /unknown-skill ok",
    );
  });

  it("does not rewrite URL paths", () => {
    expect(normalizeSlashSkillMentions("https://x.com/foo", SKILL_NAMES)).toBe(
      "https://x.com/foo",
    );
  });
});

describe("getSlashCompletion", () => {
  it("detects slash at line start with empty catalog allowed", () => {
    expect(getSlashCompletion("/front", 6)).toEqual({
      query: "front",
      slashStart: 0,
    });
  });

  it("detects slash after whitespace", () => {
    expect(getSlashCompletion("hi /py", 6)).toEqual({
      query: "py",
      slashStart: 3,
    });
  });

  it("returns null when slash is not a mention start", () => {
    expect(getSlashCompletion("https://x.com/", 15)).toBeNull();
  });
});

describe("filterSlashCatalog", () => {
  it("returns prefix matches before substring matches", () => {
    const items: SlashCatalogItem[] = [
      {
        kind: "command",
        id: "1",
        label: "typescript-doctor",
        insertText: "/typescript-doctor",
      },
      { kind: "skill", id: "2", label: "typescript", insertText: "$typescript" },
    ];
    const out = filterSlashCatalog(items, "typescript", 10);
    expect(out.map((i) => i.label)).toEqual(["typescript", "typescript-doctor"]);
  });

  it("with empty query returns first slice", () => {
    expect(filterSlashCatalog(CATALOG, "", 2).length).toBe(2);
  });

  it("ranks workspace scope before user for the same label length", () => {
    const items: SlashCatalogItem[] = [
      {
        kind: "command",
        id: "u",
        label: "abc",
        insertText: "/abc",
        scope: "user",
      },
      {
        kind: "command",
        id: "w",
        label: "abc",
        insertText: "/abc",
        scope: "workspace",
      },
    ];
    const out = filterSlashCatalog(items, "abc", 10);
    expect(out.map((i) => i.scope)).toEqual(["workspace", "user"]);
  });
});

describe("filterSkillsForSlashQuery", () => {
  it("prefix-matches case-insensitively", () => {
    const out = filterSkillsForSlashQuery(SKILLS, "front");
    expect(out.map((s) => s.name)).toEqual(["frontend-engineering"]);
  });
});
