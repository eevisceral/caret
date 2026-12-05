#!/usr/bin/env node
/**
 * Cursor @cursor/sdk bridge for Caret: reads JSON-RPC lines on stdin,
 * emits envelope lines on stdout for Tauri (see cursor_sdk_sidecar.rs).
 */
import { Agent, Cursor, type Run, type SDKAgent, type SDKConnectionState } from "@cursor/sdk";
import path from "node:path";
import * as readline from "node:readline";
import { restoreConversation } from "./history.ts";

import {
  caretConnected,
  caretStderrLine,
  caretThreadRemap,
  emitAssistantDelta,
  emitTurnCompleted,
  emitTurnStarted,
  freshDeltaScratch,
  interceptDeltaToEvent,
  toolCallToEvent,
  usageToEvent,
} from "./sdkEventMirror.ts";

const [nodeMajor, nodeMinor] = process.versions.node.split(".").map((part) => Number(part));
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
  console.error(
    `Caret agent sidecar needs Node.js 22.13 or newer. This process is ${process.versions.node}.`,
  );
  process.exit(1);
}

type Op =
  | { op: "ping"; id: string }
  | { op: "prepareAssignment"; id: string; workspaceId: string; threadId: string; cwd: string }
  | { op: "listAgents"; id: string; cwd: string; cursor?: string | null; limit?: number }
  | { op: "listCloudAgents"; id: string; cursor?: string | null; limit?: number }
  | {
      op: "launchCloudAgent";
      id: string;
      repoUrl: string;
      startingRef?: string | null;
      autoCreatePR?: boolean;
      model?: string | null;
    }
  | { op: "listModels"; id: string }
  | { op: "sdkVersions"; id: string }
  | { op: "checkApiKey"; id: string }
  | {
      op: "attachAgent";
      id: string;
      workspaceId: string;
      threadId: string;
      cwd: string;
      includeHistory?: boolean;
      model?: string | null;
      access_mode?: string | null;
    }
  | { op: "closeAgent"; id: string; workspaceId: string; threadId: string }
  | {
      op: "sendPrompt";
      id: string;
      workspaceId: string;
      threadId: string;
      cwd: string;
      text: string;
      model?: string | null;
      access_mode?: string | null;
      pending_new_thread: boolean;
      skip_resume?: boolean;
      turn_id: string;
    }
  | { op: "cancelRun"; id: string; workspaceId: string; threadId: string; turnId: string }
  | {
      op: "respondPermission";
      id: string;
      workspaceId: string;
      threadId: string;
      request_id?: unknown;
      result?: unknown;
    };

const agents = new Map<string, SDKAgent>();
type ActiveRun = {
  turnId: string;
  run?: Promise<Run>;
  cancellation?: Promise<void>;
};
const runsByThread = new Map<string, ActiveRun>();

function requestCancellation(handle: ActiveRun): Promise<void> {
  if (!handle.run) {
    return Promise.reject(new Error("The agent is still starting."));
  }
  handle.cancellation ??= handle.run
    .then(async (run) => {
      if (!run.supports("cancel")) {
        throw new Error(run.unsupportedReason("cancel") ?? "This run cannot be cancelled.");
      }
      await run.cancel();
    })
    .catch((error: unknown) => {
      handle.cancellation = undefined;
      throw error;
    });
  return handle.cancellation;
}

function noteConnection(workspaceId: string, state: SDKConnectionState) {
  if (state.state === "reconnecting") {
    envelopeEvent(
      caretStderrLine(
        workspaceId,
        `[sdk] reconnecting to Cursor (attempt ${state.attempt})\n`,
      ),
    );
  }
}

async function disposeAgent(agent: SDKAgent) {
  await agent[Symbol.asyncDispose]();
}

function sessKey(workspaceId: string, threadId: string) {
  return `${workspaceId}:${threadId}`;
}

function reply(id: string, payload: Record<string, unknown>) {
  process.stdout.write(
    JSON.stringify({
      reply: { id, payload },
    }) + "\n",
  );
}

/** Top-level envelopes consumed by Rust (mirrors CLI forwarder shape). */
function envelopeEvent(o: Record<string, unknown>) {
  process.stdout.write(JSON.stringify(o) + "\n");
}

function apiKey(): string | undefined {
  const k = process.env.CURSOR_API_KEY?.trim();
  return k && k.length > 0 ? k : undefined;
}

const COMPOSER_STANDARD = { id: "composer-2.5", params: [{ id: "fast", value: "false" }] };

function modelSelection(model?: string | null) {
  const m = model?.trim();
  if (!m) return undefined;
  return m === COMPOSER_STANDARD.id ? COMPOSER_STANDARD : { id: m };
}

function sandboxForAccess(access_mode?: string | null): { sandboxOptions?: { enabled: boolean } } {
  if (access_mode === "read-only" || access_mode === "workspace") {
    return { sandboxOptions: { enabled: true } };
  }
  if (access_mode === "full-access") {
    return { sandboxOptions: { enabled: false } };
  }
  return {};
}

function localWorkspace(cwd: string, access_mode?: string | null, workspaceId?: string) {
  const abs = path.resolve(cwd);
  return {
    cwd: abs,
    ...sandboxForAccess(access_mode),
    ...(workspaceId
      ? { onConnectionStateChange: (state: SDKConnectionState) => noteConnection(workspaceId, state) }
      : {}),
  };
}

async function getOrAttachAgent(opts: {
  workspaceId: string;
  threadId: string;
  cwd: string;
  model?: string | null;
  access_mode?: string | null;
  pendingNew: boolean;
  skipResume: boolean;
}): Promise<{ agent: SDKAgent; activeThreadId: string }> {
  const provisionalKey = sessKey(opts.workspaceId, opts.threadId);
  let agent = agents.get(provisionalKey);
  let activeThreadId = opts.threadId;

  if (agent) {
    activeThreadId = agent.agentId;
    return { agent, activeThreadId };
  }

  const ak = apiKey();
  if (!ak) {
    throw new Error("CURSOR_API_KEY is not set — add Cursor Integrations API key or app settings.");
  }

  const cloudThread = opts.threadId.startsWith("bc-");
  const createNew =
    !cloudThread &&
    (opts.pendingNew || opts.skipResume || opts.threadId === "" || opts.threadId === "new");

  if (cloudThread) {
    agent = await Agent.resume(opts.threadId, {
      apiKey: ak,
      model: modelSelection(opts.model),
    });
    activeThreadId = agent.agentId;
    agents.set(sessKey(opts.workspaceId, activeThreadId), agent);
    return { agent, activeThreadId };
  }

  if (createNew) {
    const model = modelSelection(opts.model) ?? COMPOSER_STANDARD;
    agent = await Agent.create({
      apiKey: ak,
      model,
      local: localWorkspace(opts.cwd, opts.access_mode, opts.workspaceId),
    });
    const rid = agent.agentId;
    agents.set(sessKey(opts.workspaceId, rid), agent);
    if (rid !== opts.threadId) {
      agents.set(provisionalKey, agent);
      envelopeEvent(caretThreadRemap(opts.workspaceId, opts.threadId, rid));
    }
    activeThreadId = rid;
    return { agent, activeThreadId };
  }

  agent = await Agent.resume(opts.threadId, {
    apiKey: ak,
    local: localWorkspace(opts.cwd, undefined, opts.workspaceId),
    model: modelSelection(opts.model),
  });
  activeThreadId = agent.agentId;
  agents.set(sessKey(opts.workspaceId, activeThreadId), agent);
  if (activeThreadId !== opts.threadId) {
    agents.set(provisionalKey, agent);
  }
  return { agent, activeThreadId };
}

async function handleLine(lineRaw: string) {
  let msg: Op;
  try {
    msg = JSON.parse(lineRaw) as Op;
  } catch {
    return;
  }
  if (!(msg && typeof msg === "object" && "op" in msg && "id" in msg)) return;

  const id = (msg as { id: string }).id;
  let replied = false;

  try {
    switch (msg.op) {
      case "ping": {
        reply(id, { ok: true });
        break;
      }
      case "prepareAssignment": {
        const { activeThreadId } = await getOrAttachAgent({
          workspaceId: msg.workspaceId,
          threadId: msg.threadId,
          cwd: msg.cwd,
          access_mode: "workspace",
          pendingNew: true,
          skipResume: false,
        });
        reply(id, { threadId: activeThreadId });
        break;
      }
      case "listCloudAgents": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { error: "Open the composer’s session options to save a Cursor API key." });
          break;
        }
        const { items, nextCursor } = await Agent.list({
          runtime: "cloud",
          apiKey: ak,
          cursor: msg.cursor ?? undefined,
          limit: msg.limit ?? 30,
        });
        reply(id, {
          result: {
            agents: items.map((item) => ({
              id: item.agentId,
              name: item.name,
              summary: item.summary,
              status: item.status ?? "finished",
            })),
            nextCursor: nextCursor ?? null,
          },
        });
        break;
      }
      case "launchCloudAgent": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { error: "Open the composer’s session options to save a Cursor API key." });
          break;
        }
        const repoUrl = msg.repoUrl.trim();
        let parsed: URL;
        try {
          parsed = new URL(repoUrl);
        } catch {
          reply(id, { error: "Repository must be an https URL." });
          break;
        }
        if (parsed.protocol !== "https:") {
          reply(id, { error: "Repository must be an https URL." });
          break;
        }
        const startingRef = msg.startingRef?.trim();
        const agent = await Agent.create({
          apiKey: ak,
          model: modelSelection(msg.model) ?? COMPOSER_STANDARD,
          cloud: {
            repos: [{ url: repoUrl, ...(startingRef ? { startingRef } : {}) }],
            autoCreatePR: msg.autoCreatePR !== false,
          },
        });
        agents.set(sessKey("cloud", agent.agentId), agent);
        reply(id, { agentId: agent.agentId });
        break;
      }
      case "listAgents": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { error: "Open the composer’s session options to save a Cursor API key." });
          break;
        }
        const { items, nextCursor } = await Agent.list({
          runtime: "local",
          cwd: path.resolve(msg.cwd),
          cursor: msg.cursor ?? undefined,
          limit: msg.limit ?? 50,
        });
        const data = items.map((a) => ({
          id: a.agentId,
          chatId: a.agentId,
          preview: a.summary || a.name || "",
          cwd: msg.cwd,
          createdAt: a.createdAt ?? a.lastModified ?? 0,
          created_at: a.createdAt ?? a.lastModified ?? 0,
        }));
        reply(id, {
          result: {
            data,
            nextCursor: nextCursor ?? null,
          },
        });
        break;
      }
      case "listModels": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { error: "Open the composer’s session options to save a Cursor API key." });
          break;
        }
        const models = await Cursor.models.list({ apiKey: ak });
        const rows = models.map((m) => ({
          id: m.id,
          model: m.id,
          displayName: m.displayName,
          description: m.description,
        }));
        reply(id, { result: { data: rows } });
        break;
      }
      case "sdkVersions": {
        reply(id, {
          sdkPackage: "@cursor/sdk",
        });
        break;
      }
      case "checkApiKey": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { authenticated: false, message: "CURSOR_API_KEY is not set." });
          break;
        }
        await Cursor.me({ apiKey: ak });
        reply(id, { authenticated: true, message: "Cursor verified the API key." });
        break;
      }
      case "attachAgent": {
        const { activeThreadId } = await getOrAttachAgent({
          workspaceId: msg.workspaceId,
          threadId: msg.threadId,
          cwd: msg.cwd,
          model: msg.model,
          access_mode: msg.access_mode,
          pendingNew: false,
          skipResume: false,
        });
        if (!msg.includeHistory || runsByThread.has(sessKey(msg.workspaceId, activeThreadId))) {
          reply(id, { ok: true });
          break;
        }
        try {
          const messages = await Agent.messages.list(activeThreadId, {
            runtime: "local",
            cwd: path.resolve(msg.cwd),
          });
          reply(id, { ok: true, thread: { turns: restoreConversation(messages) } });
        } catch {
          reply(id, { ok: true, historyError: "The Cursor SDK could not load the saved transcript." });
        }
        break;
      }
      case "closeAgent": {
        const k = sessKey(msg.workspaceId, msg.threadId);
        const run = runsByThread.get(k);
        if (run) {
          await requestCancellation(run);
          await (await run.run!).wait();
        }
        const ag = agents.get(k);
        if (ag) {
          await disposeAgent(ag);
          for (const [key, value] of agents) {
            if (value === ag) agents.delete(key);
          }
        }
        reply(id, { ok: true });
        break;
      }
      case "cancelRun": {
        const handle = runsByThread.get(sessKey(msg.workspaceId, msg.threadId));
        if (!handle || handle.turnId !== msg.turnId) {
          throw new Error("This run is no longer active.");
        }
        await requestCancellation(handle);
        reply(id, { ok: true });
        break;
      }
      case "respondPermission": {
        reply(id, {
          error: "This Cursor runtime does not support responding to tool approvals from Caret.",
        });
        break;
      }
      case "sendPrompt": {
        const provisionalKey = sessKey(msg.workspaceId, msg.threadId);
        if (runsByThread.has(provisionalKey)) {
          reply(id, {
            error: "This agent is already running. Stop it before sending another message.",
          });
          break;
        }
        const handle: ActiveRun = { turnId: msg.turn_id };
        runsByThread.set(provisionalKey, handle);
        let activeThreadId = msg.threadId;
        let accepted = false;
        let run: Run | undefined;
        let outcome: "finished" | "error" | "cancelled" | "unknown" = "unknown";
        const scratch = freshDeltaScratch();
        let surfacedRunError = false;
        const surfaceRunError = (chunk: string) => {
          const text = chunk.trim();
          if (!text || surfacedRunError) return;
          surfacedRunError = true;
          if (!scratch.assistantId) {
            scratch.assistantId = `run-error-${msg.turn_id}`;
          }
          envelopeEvent(
            emitAssistantDelta(
              msg.workspaceId,
              activeThreadId,
              scratch.assistantId,
              scratch.sawTextDelta ? `\n\n${text}` : text,
            ),
          );
          envelopeEvent(caretStderrLine(msg.workspaceId, `[sdk/run] ${text}\n`));
        };
        try {
          const { agent: sdkAgent, activeThreadId: attachedId } = await getOrAttachAgent({
            workspaceId: msg.workspaceId,
            threadId: msg.threadId,
            cwd: msg.cwd,
            model: msg.model,
            access_mode: msg.access_mode,
            pendingNew: msg.pending_new_thread,
            skipResume: !!msg.skip_resume,
          });
          activeThreadId = attachedId;
          const activeKey = sessKey(msg.workspaceId, activeThreadId);
          const occupant = runsByThread.get(activeKey);
          if (occupant && occupant !== handle) {
            reply(id, {
              error: "This agent is already running. Stop it before sending another message.",
            });
            break;
          }
          runsByThread.set(activeKey, handle);

          const requestedModel = modelSelection(msg.model);
          handle.run = Promise.resolve().then(() => sdkAgent.send(msg.text, {
            ...(requestedModel ? { model: requestedModel } : {}),
            onDelta: async ({ update }) => {
              const mapped = interceptDeltaToEvent(
                msg.workspaceId,
                activeThreadId,
                scratch,
                update,
                msg.turn_id,
              );
              if (mapped) envelopeEvent(mapped);
            },
          }));
          envelopeEvent(caretConnected(msg.workspaceId, activeThreadId, sdkAgent.model));
          envelopeEvent(emitTurnStarted(msg.workspaceId, activeThreadId, msg.turn_id));
          reply(id, { ok: true, threadId: activeThreadId });
          replied = true;
          accepted = true;

          const started = await handle.run;
          run = started;
          const stream = (async () => {
            try {
              for await (const ev of started.stream()) {
                if (ev.type === "tool_call") {
                  const mapped = toolCallToEvent(msg.workspaceId, activeThreadId, ev);
                  if (mapped) envelopeEvent(mapped);
                  continue;
                }
                if (ev.type === "usage") {
                  envelopeEvent(usageToEvent(msg.workspaceId, activeThreadId, ev.usage, msg.turn_id));
                  continue;
                }
                if (ev.type === "thinking" && ev.text && !scratch.sawThinkingDelta) {
                  const mapped = interceptDeltaToEvent(msg.workspaceId, activeThreadId, scratch, {
                    type: "thinking-delta",
                    text: ev.text,
                  });
                  if (mapped) envelopeEvent(mapped);
                  continue;
                }
                if (ev.type === "assistant" && !scratch.sawTextDelta) {
                  for (const block of ev.message.content) {
                    if (block.type !== "text" || !block.text) continue;
                    const mapped = interceptDeltaToEvent(msg.workspaceId, activeThreadId, scratch, {
                      type: "text-delta",
                      text: block.text,
                    });
                    if (mapped) envelopeEvent(mapped);
                  }
                  continue;
                }
                if (
                  ev.type === "status" &&
                  (ev.status === "ERROR" || ev.status === "EXPIRED") &&
                  ev.message
                ) {
                  surfaceRunError(ev.message);
                }
              }
            } catch {
              /* Stream ends when the run completes. */
            }
          })();

          const result = await started.wait();
          outcome = result.status;
          await stream;
          if (result.status === "error") {
            surfaceRunError(result.error?.message || "The agent run failed.");
          }
        } catch (e: unknown) {
          const chunk = String(e instanceof Error ? e.message : e);
          if (!replied) {
            reply(id, { error: chunk });
            replied = true;
          } else {
            outcome = run ? "unknown" : "error";
            surfaceRunError(chunk);
          }
        } finally {
          for (const [key, value] of runsByThread) {
            if (value === handle) runsByThread.delete(key);
          }
          if (accepted) {
            envelopeEvent(
              emitTurnCompleted(msg.workspaceId, activeThreadId, msg.turn_id, outcome, run?.durationMs),
            );
          }
        }
        break;
      }
      default:
        reply(id, { error: `unknown op` });
        break;
    }
  } catch (e: unknown) {
    const msgText = String(e instanceof Error ? e.message : e);
    if (!replied) {
      reply(id, { error: msgText });
    } else {
      envelopeEvent(caretStderrLine("", `[sdk] ${msgText}\n`));
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false,
});

rl.on("line", (line) => {
  if (!line.trim()) return;
  void handleLine(line);
});

rl.on("close", () => {
  const open = [...new Set(agents.values())];
  agents.clear();
  void Promise.all(open.map((agent) => disposeAgent(agent).catch(() => undefined))).then(() =>
    Agent.disposeLocalStores(),
  );
});
