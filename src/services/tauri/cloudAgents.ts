/**
 * Cloud agents through the Cursor SDK sidecar (`bc-` ids).
 * Local agents stay on `send_user_message`. The account API key is the
 * sidecar's `CURSOR_API_KEY`, not a second HTTP client.
 */
import { invoke } from "./tauriInvoke";

export type SdkCloudAgent = {
  id: string;
  name: string;
  summary: string;
  status: string;
};

export async function listSdkCloudAgents(): Promise<SdkCloudAgent[]> {
  const result = await invoke<{ agents?: SdkCloudAgent[] }>("list_cloud_agents");
  return result.agents ?? [];
}

export async function launchSdkCloudAgent(input: {
  repoUrl: string;
  startingRef?: string;
  autoCreatePr: boolean;
}): Promise<string> {
  const result = await invoke<{ agentId: string }>("launch_cloud_agent", {
    repoUrl: input.repoUrl,
    startingRef: input.startingRef ?? null,
    autoCreatePr: input.autoCreatePr,
    model: null,
  });
  return result.agentId;
}

export async function promptSdkCloudAgent(agentId: string, text: string): Promise<string> {
  const result = await invoke<{ turnId: string }>("prompt_cloud_agent", {
    agentId,
    text,
    model: null,
  });
  return result.turnId;
}

export async function stopSdkCloudAgent(agentId: string, turnId: string): Promise<void> {
  await invoke("stop_cloud_agent", { agentId, turnId });
}
