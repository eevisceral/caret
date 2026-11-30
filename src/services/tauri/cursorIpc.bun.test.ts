import { beforeEach, describe, expect, it, mock } from "bun:test";

const invokeMock = mock((..._args: unknown[]) => Promise.resolve({}));

mock.module("./tauriInvoke.ts", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

mock.module("@tauri-apps/plugin-dialog", () => ({
  open: mock(() => null),
}));

const {
  checkAuthStatus,
  getAccountRateLimits,
  getAgentAbout,
  getAgentCliVersion,
  getWorkspaceFileIndex,
  gitCheckoutLocalBranch,
  gitFetch,
  gitPull,
  gitPush,
  listGitLocalBranches,
  loginAgent,
  logoutAgent,
  respondToServerRequest,
  runAgentCliUpdate,
  startReview,
} = await import("./cursorIpc");

describe("cursorIpc invoke contracts", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(() => Promise.resolve({}));
  });

  it("starts review with expected payload", async () => {
    await startReview("w1", "t1", { type: "uncommittedChanges" }, "inline");

    expect(invokeMock).toHaveBeenCalledWith("start_review", {
      workspaceId: "w1",
      threadId: "t1",
      target: { type: "uncommittedChanges" },
      delivery: "inline",
    });
  });

  it("sends approval decision payload to respond_to_server_request", async () => {
    await respondToServerRequest("w1", "t1", 42, "accept");

    expect(invokeMock).toHaveBeenCalledWith("respond_to_server_request", {
      workspaceId: "w1",
      threadId: "t1",
      requestId: 42,
      result: { decision: "accept" },
    });
  });

  it("reads rate limits from account_rate_limits", async () => {
    await getAccountRateLimits("w2");

    expect(invokeMock).toHaveBeenCalledWith("account_rate_limits", {
      workspaceId: "w2",
    });
  });

  it("invokes agent_about with workspaceId", async () => {
    invokeMock.mockImplementation(() => Promise.resolve({ result: { text: "About this agent." } }));

    const out = await getAgentAbout("ws-about-1");

    expect(invokeMock).toHaveBeenCalledWith("agent_about", {
      workspaceId: "ws-about-1",
    });
    expect(out).toEqual({ result: { text: "About this agent." } });
  });

  it("invokes agent_cli_version with workspaceId", async () => {
    invokeMock.mockImplementation(() => Promise.resolve({ version: "agent 1.2.3" }));

    const out = await getAgentCliVersion("ws-cli-1");

    expect(invokeMock).toHaveBeenCalledWith("agent_cli_version", {
      workspaceId: "ws-cli-1",
    });
    expect(out).toEqual({ version: "agent 1.2.3" });
  });

  it("invokes agent_cli_update with workspaceId", async () => {
    invokeMock.mockImplementation(() =>
      Promise.resolve({ success: true, stdout: "ok", stderr: "" }),
    );

    const out = await runAgentCliUpdate("ws-up-1");

    expect(invokeMock).toHaveBeenCalledWith("agent_cli_update", {
      workspaceId: "ws-up-1",
    });
    expect(out).toEqual({ success: true, stdout: "ok", stderr: "" });
  });

  it("loads workspace_file_index with workspaceId", async () => {
    invokeMock.mockImplementation(() =>
      Promise.resolve({
        files: [{ path: "src/a.ts", name: "a.ts" }],
        truncated: true,
      }),
    );

    const result = await getWorkspaceFileIndex("ws-1");

    expect(invokeMock).toHaveBeenCalledWith("workspace_file_index", {
      workspaceId: "ws-1",
    });
    expect(result.files).toEqual([{ path: "src/a.ts", name: "a.ts" }]);
    expect(result.truncated).toBe(true);
  });

  it("passes cursor binary to auth commands", async () => {
    await checkAuthStatus("/usr/local/bin/agent");
    await loginAgent("/usr/local/bin/agent");
    await logoutAgent("/usr/local/bin/agent");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "check_auth_status", {
      cursor_bin: "/usr/local/bin/agent",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "login_agent", {
      cursor_bin: "/usr/local/bin/agent",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "logout_agent", {
      cursor_bin: "/usr/local/bin/agent",
    });
  });

  it("invokes git_push with workspaceId, remote, and branch", async () => {
    await gitPush("ws-git", "upstream", "feature/x");

    expect(invokeMock).toHaveBeenCalledWith("git_push", {
      workspaceId: "ws-git",
      remote: "upstream",
      branch: "feature/x",
    });
  });

  it("invokes git_pull with workspaceId, remote, and branch", async () => {
    await gitPull("ws-git", "origin", "main");

    expect(invokeMock).toHaveBeenCalledWith("git_pull", {
      workspaceId: "ws-git",
      remote: "origin",
      branch: "main",
    });
  });

  it("invokes git_fetch with workspaceId and remote", async () => {
    await gitFetch("ws-git", "origin");

    expect(invokeMock).toHaveBeenCalledWith("git_fetch", {
      workspaceId: "ws-git",
      remote: "origin",
    });
  });

  it("invokes list_git_local_branches with workspaceId", async () => {
    invokeMock.mockImplementation(() => Promise.resolve(["main", "dev"]));

    const branches = await listGitLocalBranches("ws-br");

    expect(invokeMock).toHaveBeenCalledWith("list_git_local_branches", {
      workspaceId: "ws-br",
    });
    expect(branches).toEqual(["main", "dev"]);
  });

  it("invokes git_checkout_local_branch with workspaceId and branch", async () => {
    await gitCheckoutLocalBranch("ws-br", "dev");

    expect(invokeMock).toHaveBeenCalledWith("git_checkout_local_branch", {
      workspaceId: "ws-br",
      branch: "dev",
    });
  });
});
