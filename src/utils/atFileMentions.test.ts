import { describe, expect, it } from "vitest";

import {
  filterWorkspaceFileIndex,
  getAtCompletion,
  pickActiveMention,
} from "./atFileMentions";

describe("getAtCompletion", () => {
  it("returns null when caret before any @", () => {
    expect(getAtCompletion("hello", 0)).toBeNull();
    expect(getAtCompletion("hello", 2)).toBeNull();
  });

  it("detects @ at line start with empty query", () => {
    expect(getAtCompletion("@", 1)).toEqual({ query: "", atStart: 0 });
    expect(getAtCompletion("@src", 4)).toEqual({ query: "src", atStart: 0 });
  });

  it("detects @ after whitespace", () => {
    expect(getAtCompletion("hi @foo", 7)).toEqual({ query: "foo", atStart: 3 });
  });

  it("allows path-like query segments", () => {
    expect(getAtCompletion("@src/app.ts", 11)).toEqual({
      query: "src/app.ts",
      atStart: 0,
    });
  });

  it("does not trigger inside http:// (no @ after whitespace)", () => {
    const s = "see http://example.com";
    expect(getAtCompletion(s, s.length)).toBeNull();
  });

  it("does not trigger for email-like user@host", () => {
    expect(getAtCompletion("mail user@host.com now", 18)).toBeNull();
  });

  it("does not trigger when @ is preceded by non-whitespace", () => {
    expect(getAtCompletion("foo/@bar", 8)).toBeNull();
  });
});

describe("filterWorkspaceFileIndex", () => {
  const files = [
    { path: "src/deep/foo.ts", name: "foo.ts" },
    { path: "lib/foo.ts", name: "foo.ts" },
    { path: "README.md", name: "README.md" },
  ];

  it("returns first N sorted files when query empty", () => {
    const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
    expect(filterWorkspaceFileIndex(sorted, "", 2)).toEqual([
      { path: "lib/foo.ts", name: "foo.ts" },
      { path: "README.md", name: "README.md" },
    ]);
  });

  it("prefers basename prefix over path substring", () => {
    const out = filterWorkspaceFileIndex(files, "foo");
    expect(out[0]?.path).toBe("lib/foo.ts");
    expect(out.map((f) => f.path)).toContain("src/deep/foo.ts");
  });

  it("matches path substring when basename does not prefix", () => {
    const out = filterWorkspaceFileIndex(files, "deep");
    expect(out.map((f) => f.path)).toEqual(["src/deep/foo.ts"]);
  });
});

describe("pickActiveMention", () => {
  it("returns null when neither active", () => {
    expect(pickActiveMention(null, null)).toBeNull();
  });

  it("returns sole candidate when only one active", () => {
    expect(pickActiveMention({ slashStart: 0 }, null)).toBe("slash");
    expect(pickActiveMention(null, { atStart: 2 })).toBe("at");
  });

  it("prefers trigger closest to caret (larger start index)", () => {
    expect(pickActiveMention({ slashStart: 0 }, { atStart: 5 })).toBe("at");
    expect(pickActiveMention({ slashStart: 7 }, { atStart: 3 })).toBe("slash");
  });
});
