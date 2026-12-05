// @vitest-environment node
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";

type Envelope = {
  event?: { message: { method: string; params: Record<string, unknown> } };
  reply?: { id: string; payload: Record<string, unknown> };
};

let directory: string;
let bundle: string;

beforeAll(async () => {
  directory = await mkdtemp(resolve(tmpdir(), "caret-sidecar-test-"));
  bundle = resolve(directory, "sidecar.cjs");
  await build({
    alias: { "@cursor/sdk": resolve("test/fixtures/cursor-runtime.cjs") },
    bundle: true,
    entryPoints: ["caret-agent-sdk/src/sidecar.ts"],
    format: "cjs",
    outfile: bundle,
    platform: "node",
  });
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function openSidecar(apiKey = "test-key") {
  const child = spawn(process.execPath, [bundle], {
    env: { ...process.env, CURSOR_API_KEY: apiKey },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const output = createInterface({ input: child.stdout });
  const lines = output[Symbol.asyncIterator]();

  return {
    send(request: Record<string, unknown>) {
      child.stdin.write(JSON.stringify({ workspaceId: "workspace", ...request }) + "\n");
    },
    async read(predicate: (entry: Envelope) => boolean) {
      for (let line = await lines.next(); !line.done; line = await lines.next()) {
        const envelope = JSON.parse(line.value) as Envelope;
        if (predicate(envelope)) return envelope;
      }
      throw new Error("Sidecar exited before emitting the expected envelope.");
    },
    close() {
      output.close();
      child.kill();
    },
  };
}

test("launches a cloud agent on an https repository and refuses any other URL", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send({ id: "bad", op: "launchCloudAgent", repoUrl: "file:///tmp/repo" });
    const rejected = await sidecar.read(({ reply }) => reply?.id === "bad");
    expect(rejected.reply?.payload.error).toBe("Repository must be an https URL.");
    sidecar.send({
      id: "launch",
      op: "launchCloudAgent",
      repoUrl: "https://github.com/acme/api",
      startingRef: "main",
      autoCreatePR: true,
    });
    const launched = await sidecar.read(({ reply }) => reply?.id === "launch");
    expect(launched.reply?.payload.agentId).toBe("bc-fixture");
  } finally {
    sidecar.close();
  }
});

const start = (id: string, text: string) => ({
  id,
  op: "sendPrompt",
  threadId: "local-agent",
  turn_id: id,
  cwd: process.cwd(),
  pending_new_thread: true,
  text,
});

test.each([
  ["success", "finished"],
  ["failure", "error"],
])("reports the SDK's terminal outcome for %s", async (prompt, outcome) => {
  const sidecar = openSidecar();
  try {
    sidecar.send(start("first", prompt));
    const started = await sidecar.read(({ event }) => event?.message.method === "turn-started");
    expect(started.event?.message.params).toEqual({ threadId: "cursor-agent", turnId: "first" });
    const completed = await sidecar.read(({ event }) => event?.message.method === "turn-completed");
    expect(completed.event?.message.params).toMatchObject({ turnId: "first", outcome });
  } finally {
    sidecar.close();
  }
});

test("requests standard Composer 2.5 for both agent creation and the turn", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send({ ...start("standard", "verify-standard"), model: "composer-2.5" });
    const completed = await sidecar.read(({ event }) => event?.message.method === "turn-completed");
    expect(completed.event?.message.params.outcome).toBe("finished");
  } finally {
    sidecar.close();
  }
});

test("prepares a sandboxed assignment and runs it under the provider thread ID", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send({
      op: "prepareAssignment",
      id: "prepare",
      threadId: "caret-provisional",
      cwd: process.cwd(),
    });
    const prepared = await sidecar.read(({ reply }) => reply?.id === "prepare");
    expect(prepared.reply?.payload.threadId).toBe("cursor-agent");
    sidecar.send({
      ...start("assignment-turn", "assignment"),
      threadId: "cursor-agent",
      pending_new_thread: false,
    });
    const completed = await sidecar.read(({ event }) => event?.message.method === "turn-completed");
    expect(completed.event?.message.params).toMatchObject({
      threadId: "cursor-agent",
      turnId: "assignment-turn",
      outcome: "finished",
    });
  } finally {
    sidecar.close();
  }
});

test("rejects a stale Stop and confirms cancellation of the exact active turn", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send(start("current", "pending"));
    await sidecar.read(({ event }) => event?.message.method === "turn-started");
    const stop = { op: "cancelRun", threadId: "cursor-agent" };
    sidecar.send({ ...stop, id: "stale", turnId: "old" });
    const stale = await sidecar.read(({ reply }) => reply?.id === "stale");
    expect(stale.reply?.payload.error).toBe("This run is no longer active.");
    sidecar.send({ ...stop, id: "stop", turnId: "current" });
    const completed = await sidecar.read(({ event }) => event?.message.method === "turn-completed");
    expect(completed.event?.message.params).toMatchObject({
      turnId: "current",
      outcome: "cancelled",
    });
  } finally {
    sidecar.close();
  }
});

test("returns a provider cancellation failure without releasing the run", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send(start("current", "reject-cancel"));
    await sidecar.read(({ event }) => event?.message.method === "turn-started");
    sidecar.send({ id: "stop", op: "cancelRun", threadId: "cursor-agent", turnId: "current" });
    const result = await sidecar.read(({ reply }) => reply?.id === "stop");
    expect(result.reply?.payload.error).toBe("fixture rejected cancellation");
    sidecar.send(start("duplicate", "success"));
    const duplicate = await sidecar.read(({ reply }) => reply?.id === "duplicate");
    expect(duplicate.reply?.payload.error).toContain("already running");
  } finally {
    sidecar.close();
  }
});

test.each([
  ["accepted-key", { authenticated: true }],
  ["invalid-key", { error: "fixture rejected credential" }],
])("validates the configured key against the provider", async (apiKey, payload) => {
  const sidecar = openSidecar(apiKey);
  try {
    sidecar.send({ id: "auth", op: "checkApiKey" });
    const checked = await sidecar.read(({ reply }) => reply?.id === "auth");
    expect(checked.reply?.payload).toMatchObject(payload);
  } finally {
    sidecar.close();
  }
});

test("restores chat text from the saved SDK conversation", async () => {
  const sidecar = openSidecar();
  try {
    sidecar.send({
      id: "history",
      op: "attachAgent",
      cwd: process.cwd(),
      threadId: "cursor-agent",
      includeHistory: true,
    });
    const history = await sidecar.read(({ reply }) => reply?.id === "history");
    expect(history.reply?.payload.thread).toEqual({
      turns: [{
        items: [
          {
            id: "cursor-agent:0:user",
            type: "userMessage",
            content: [{ type: "text", text: "previous prompt" }],
          },
          { id: "cursor-agent:0:assistant:1", type: "agentMessage", text: "previous answer" },
        ],
      }],
    });
  } finally {
    sidecar.close();
  }
});
