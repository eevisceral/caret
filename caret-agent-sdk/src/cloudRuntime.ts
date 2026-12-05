import { Agent, type SDKAgent } from "@cursor/sdk";
import { defaultModel, modelSelection } from "./modelSelection.ts";

export function isCloudAgentId(threadId: string): boolean {
  return threadId.startsWith("bc-");
}

export function cloudRepositoryError(repoUrl: string): string | null {
  try {
    if (new URL(repoUrl).protocol !== "https:") {
      return "Repository must be an https URL.";
    }
  } catch {
    return "Repository must be an https URL.";
  }
  return null;
}

export async function resumeCloudAgent(input: {
  apiKey: string;
  threadId: string;
  model?: string | null;
}): Promise<SDKAgent> {
  return Agent.resume(input.threadId, {
    apiKey: input.apiKey,
    model: modelSelection(input.model),
  });
}

export async function listCloudAgents(input: {
  apiKey: string;
  cursor?: string;
  limit?: number;
}) {
  const { items, nextCursor } = await Agent.list({
    runtime: "cloud",
    apiKey: input.apiKey,
    cursor: input.cursor,
    limit: input.limit ?? 30,
  });
  return {
    agents: items.map((item) => ({
      id: item.agentId,
      name: item.name,
      summary: item.summary,
      status: item.status ?? "finished",
    })),
    nextCursor: nextCursor ?? null,
  };
}

export async function launchCloudAgent(input: {
  apiKey: string;
  repoUrl: string;
  startingRef?: string;
  autoCreatePR?: boolean;
  model?: string | null;
}): Promise<SDKAgent> {
  return Agent.create({
    apiKey: input.apiKey,
    model: modelSelection(input.model) ?? defaultModel(),
    cloud: {
      repos: [{
        url: input.repoUrl,
        ...(input.startingRef ? { startingRef: input.startingRef } : {}),
      }],
      autoCreatePR: input.autoCreatePR !== false,
    },
  });
}
