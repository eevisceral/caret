import { describe, expect, it } from "vitest";
import { formatGitOperationError } from "./formatGitOperationError";

const mergeFriendly =
  "This workspace only supports fast-forward sync with the remote. A merge is required, which is not available here yet. Use a terminal to merge or rebase, then return to try again.";

describe("formatGitOperationError", () => {
  it("maps merge required - not implemented phrasing (case-insensitive)", () => {
    expect(
      formatGitOperationError(new Error("Merge required - not implemented")),
    ).toBe(mergeFriendly);
    expect(
      formatGitOperationError("MERGE REQUIRED - NOT IMPLEMENTED"),
    ).toBe(mergeFriendly);
  });

  it("maps merge required + not implemented when not a single hyphen phrase", () => {
    expect(
      formatGitOperationError(
        new Error("Merge required for branch; not implemented in app"),
      ),
    ).toBe(mergeFriendly);
  });

  it("returns Error message for other errors", () => {
    expect(formatGitOperationError(new Error("network timeout"))).toBe(
      "network timeout",
    );
  });

  it("returns string input unchanged when not a merge message", () => {
    expect(formatGitOperationError("Something went wrong")).toBe(
      "Something went wrong",
    );
  });
});
