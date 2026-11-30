import { describe, expect, it } from "vitest";
import { mergeGitLogEntries } from "./gitLogMerge";

const e = (sha: string, s = "m") => ({ sha, summary: s, author: "a", timestamp: 0 });

describe("mergeGitLogEntries", () => {
  it("appends new commits", () => {
    expect(mergeGitLogEntries([e("a1")], [e("b1")])).toEqual([e("a1"), e("b1")]);
  });
  it("skips duplicate shas", () => {
    expect(mergeGitLogEntries([e("a1")], [e("a1"), e("b1")])).toEqual([e("a1"), e("b1")]);
  });
  it("returns previous when page empty", () => {
    expect(mergeGitLogEntries([e("a1")], [])).toEqual([e("a1")]);
  });
});
