#!/usr/bin/env node
/**
 * Cursor @cursor/sdk bridge for Caret: reads JSON-RPC lines on stdin,
 * emits envelope lines on stdout for Tauri (see cursor_sdk_sidecar.rs).
 */
import { Agent, Cursor } from "@cursor/sdk";
import path from "node:path";
import * as readline from "node:readline";

import {
  caretConnected,
  caretStderrLine,
  caretThreadRemap,
  emitAssistantDelta,
  emitTurnCompleted,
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
  | { op: "listAgents"; id: string; cwd: string; cursor?: string | null; limit?: number }
  | { op: "listModels"; id: string }
  | { op: "sdkVersions"; id: string }
  | { op: "checkApiKey"; id: string }
  | {
      op: "attachAgent";
      id: string;
      workspaceId: string;
      threadId: string;
      cwd: string;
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
  | { op: "cancelRun"; id: string; workspaceId: string; threadId: string }
  | {
      op: "respondPermission";
      id: string;
      workspaceId: string;
      threadId: string;
      request_id?: unknown;
      result?: unknown;
    };

const agents = new Map<string, import("@cursor/sdk").SDKAgent>();
const runsByThread = new Map<string, { cancel: () => Promise<void> }>();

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

function modelSelection(model?: string | null) {
  const m = model?.trim();
  if (!m) return undefined;
  return { id: m };
}

function sandboxForAccess(access_mode?: string | null): { sandboxOptions?: { enabled: boolean } } {
  if (access_mode === "read-only") {
    return { sandboxOptions: { enabled: true } };
  }
  if (access_mode === "full-access") {
    return { sandboxOptions: { enabled: false } };
  }
  return {};
}

function localWorkspace(cwd: string, access_mode?: string | null) {
  const abs = path.resolve(cwd);
  return { cwd: abs, ...sandboxForAccess(access_mode) };
}

const DEFAULT_MODEL = "composer-2.5";

async function getOrAttachAgent(opts: {
  workspaceId: string;
  threadId: string;
  cwd: string;
  model?: string | null;
  access_mode?: string | null;
  pendingNew: boolean;
  skipResume: boolean;
}): Promise<{ agent: import("@cursor/sdk").SDKAgent; activeThreadId: string }> {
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

  const createNew =
    opts.pendingNew || opts.skipResume || opts.threadId === "" || opts.threadId === "new";

  if (createNew) {
    const sel = modelSelection(opts.model)?.id ?? DEFAULT_MODEL;
    agent = await Agent.create({
      apiKey: ak,
      model: { id: sel },
      local: localWorkspace(opts.cwd, opts.access_mode),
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
    local: localWorkspace(opts.cwd, undefined),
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
      case "listAgents": {
        const ak = apiKey();
        if (!ak) {
          reply(id, { error: "CURSOR_API_KEY missing" });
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
          reply(id, { error: "CURSOR_API_KEY missing" });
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
        reply(id, {
          authenticated: !!ak,
          message: ak ? "CURSOR_API_KEY set" : "CURSOR_API_KEY not set.",
        });
        break;
      }
      case "attachAgent": {
        await getOrAttachAgent({
          workspaceId: msg.workspaceId,
          threadId: msg.threadId,
          cwd: msg.cwd,
          model: msg.model,
          access_mode: msg.access_mode,
          pendingNew: false,
          skipResume: false,
        });
        reply(id, { ok: true });
        break;
      }
      case "closeAgent": {
        const k = sessKey(msg.workspaceId, msg.threadId);
        const ag = agents.get(k);
        if (ag) {
          ag.close();
          for (const [key, value] of agents) {
            if (value === ag) agents.delete(key);
          }
        }
        const run = runsByThread.get(k);
        if (run) {
          await run.cancel().catch(() => undefined);
          for (const [key, value] of runsByThread) {
            if (value === run) runsByThread.delete(key);
          }
        }
        reply(id, { ok: true });
        break;
      }
      case "cancelRun": {
        const handle = runsByThread.get(sessKey(msg.workspaceId, msg.threadId));
        if (handle) {
          await handle.cancel().catch(() => undefined);
          for (const [key, value] of runsByThread) {
            if (value === handle) runsByThread.delete(key);
          }
        }
        reply(id, { ok: true });
        break;
      }
      case "respondPermission": {
        reply(id, {
          error:
            "This runtime has no approval request to resolve. SDK stream request events are run correlation, not a permission prompt.",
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
        const handle: { cancel: () => Promise<void> } = {
          cancel: async () => {},
        };
        runsByThread.set(provisionalKey, handle);
        let activeThreadId = msg.threadId;
        let accepted = false;
        let run: Awaited<ReturnType<import("@cursor/sdk").SDKAgent["send"]>> | undefined;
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

          reply(id, { ok: true, threadId: activeThreadId });
          replied = true;
          accepted = true;
          envelopeEvent(caretConnected(msg.workspaceId, activeThreadId, sdkAgent.model));

          const started = await sdkAgent.send(msg.text, {
            ...(modelSelection(msg.model) ? { model: modelSelection(msg.model) } : {}),
            onDelta: async ({ update }) => {
              const mapped = interceptDeltaToEvent(
                msg.workspaceId,
                activeThreadId,
                scratch,
                update,
              );
              if (mapped) envelopeEvent(mapped);
            },
            local:
              msg.access_mode === "full-access"
                ? {
                    force: true,
                  }
                : undefined,
          });
          run = started;
          handle.cancel = () => started.cancel();

          void (async () => {
            try {
              for await (const ev of started.stream()) {
                if (ev.type === "tool_call") {
                  const mapped = toolCallToEvent(msg.workspaceId, activeThreadId, ev);
                  if (mapped) envelopeEvent(mapped);
                  continue;
                }
                if (ev.type === "usage") {
                  envelopeEvent(usageToEvent(msg.workspaceId, activeThreadId, ev.usage));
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

          await started.wait();
        } catch (e: unknown) {
          const chunk = String(e instanceof Error ? e.message : e);
          if (!replied) {
            reply(id, { error: chunk });
            replied = true;
          } else {
            surfaceRunError(chunk);
          }
        } finally {
          for (const [key, value] of runsByThread) {
            if (value === handle) runsByThread.delete(key);
          }
          if (accepted) {
            envelopeEvent(
              emitTurnCompleted(msg.workspaceId, activeThreadId, msg.turn_id, run?.durationMs),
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
