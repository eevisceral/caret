import type { AgentMessage } from "@cursor/sdk";

type HistoryItem =
  | { id: string; type: "userMessage"; content: { type: "text"; text: string }[] }
  | { id: string; type: "agentMessage"; text: string };

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

function readText(value: unknown): string | undefined {
  const text = asObject(value)?.text;
  return typeof text === "string" && text.trim() ? text.slice(0, 20_000) : undefined;
}

export function restoreConversation(messages: AgentMessage[]): { items: HistoryItem[] }[] {
  const newestFirst: HistoryItem[] = [];
  for (let index = messages.length - 1; index >= 0 && newestFirst.length < 400; index--) {
    const saved = messages[index];
    const message = asObject(saved.message);
    if (message?.type !== "agentConversationTurn") continue;
    const turn = asObject(message.turn);
    const steps: unknown[] = Array.isArray(turn?.steps) ? turn.steps : [];
    for (let stepIndex = steps.length - 1; stepIndex >= 0 && newestFirst.length < 400; stepIndex--) {
      const step = asObject(steps[stepIndex]);
      const text = step?.type === "assistantMessage" ? readText(step.message) : undefined;
      if (text) {
        newestFirst.push({ id: `${saved.uuid}:assistant:${stepIndex}`, type: "agentMessage", text });
      }
    }
    const prompt = readText(turn?.userMessage);
    if (prompt && newestFirst.length < 400) {
      newestFirst.push({
        id: `${saved.uuid}:user`,
        type: "userMessage",
        content: [{ type: "text", text: prompt }],
      });
    }
  }
  return newestFirst.length ? [{ items: newestFirst.reverse() }] : [];
}
