function asString(value: unknown): string {
  return typeof value === "string" ? value : value ? String(value) : "";
}

type TurnIdLayer = { turn?: { id?: unknown }; turnId?: unknown };

function layer(o: unknown): TurnIdLayer {
  if (!o || typeof o !== "object") {
    return {};
  }
  return o as TurnIdLayer;
}

/**
 * Resolves a turn id from a `sendUserMessage` / turn-start style response: nested
 * `turn.id`, `turnId` on the unwrapped `result` object, and the same on the
 * top-level response (when `result` is absent or merged).
 */
export function parseSendUserMessageTurnId(
  response: Record<string, unknown>,
): string {
  const result = layer(response.result ?? response);
  const top = response as TurnIdLayer;
  return asString(
    result.turn?.id ??
      result.turnId ??
      top.turn?.id ??
      top.turnId ??
      "",
  );
}
