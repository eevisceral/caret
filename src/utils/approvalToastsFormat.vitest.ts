import { describe, expect, it } from "vitest";
import {
  approvalHeadlineFromMethod,
  summarizeApprovalParams,
} from "./approvalToastsFormat";

describe("approvalHeadlineFromMethod", () => {
  it("decamelizes the last segment before requestApproval", () => {
    expect(approvalHeadlineFromMethod("item/commandExecution/requestApproval")).toBe(
      "Command execution",
    );
    expect(approvalHeadlineFromMethod("item/permissions/requestApproval")).toBe("Permissions");
  });
});

describe("summarizeApprovalParams", () => {
  it("prefers path and tool type", () => {
    expect(
      summarizeApprovalParams("m", {
        path: "/a/b",
        toolType: "write",
      }),
    ).toBe("write: /a/b");
  });

  it("returns null when nothing to show", () => {
    expect(summarizeApprovalParams("m", {})).toBe(null);
  });
});
