import { Agent, type SDKAgent, type SDKConnectionState } from "@cursor/sdk";
import path from "node:path";
import { defaultModel, modelSelection } from "./modelSelection.ts";

function sandboxForAccess(accessMode?: string | null): { sandboxOptions?: { enabled: boolean } } {
  if (accessMode === "read-only" || accessMode === "workspace") {
    return { sandboxOptions: { enabled: true } };
  }
  if (accessMode === "full-access") {
    return { sandboxOptions: { enabled: false } };
  }
  return {};
}

export function localWorkspace(
  cwd: string,
  accessMode: string | null | undefined,
  onConnection?: (state: SDKConnectionState) => void,
) {
  return {
    cwd: path.resolve(cwd),
    ...sandboxForAccess(accessMode),
    ...(onConnection ? { onConnectionStateChange: onConnection } : {}),
  };
}

export async function createLocalAgent(input: {
  apiKey: string;
  cwd: string;
  model?: string | null;
  accessMode?: string | null;
  onConnection?: (state: SDKConnectionState) => void;
}): Promise<SDKAgent> {
  return Agent.create({
    apiKey: input.apiKey,
    model: modelSelection(input.model) ?? defaultModel(),
    local: localWorkspace(input.cwd, input.accessMode, input.onConnection),
  });
}

export async function resumeLocalAgent(input: {
  apiKey: string;
  threadId: string;
  cwd: string;
  model?: string | null;
  onConnection?: (state: SDKConnectionState) => void;
}): Promise<SDKAgent> {
  return Agent.resume(input.threadId, {
    apiKey: input.apiKey,
    model: modelSelection(input.model),
    local: localWorkspace(input.cwd, undefined, input.onConnection),
  });
}
