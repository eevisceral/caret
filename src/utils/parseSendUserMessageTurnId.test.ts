import { describe, expect, it } from "vitest";
import { parseSendUserMessageTurnId } from "./parseSendUserMessageTurnId";

describe("parseSendUserMessageTurnId", () => {
  it("reads flat top-level turnId", () => {
    expect(
      parseSendUserMessageTurnId({ turnId: "turn-from-top" }),
    ).toBe("turn-from-top");
  });

  it("reads nested turn.id", () => {
    expect(
      parseSendUserMessageTurnId({ turn: { id: "nested-id" } }),
    ).toBe("nested-id");
  });

  it("unwraps result and reads turnId inside", () => {
    expect(
      parseSendUserMessageTurnId({
        result: { turnId: "from-result" },
      }),
    ).toBe("from-result");
  });

  it("returns empty string when no turn id is present", () => {
    expect(parseSendUserMessageTurnId({})).toBe("");
    expect(parseSendUserMessageTurnId({ other: 1 })).toBe("");
  });
});
