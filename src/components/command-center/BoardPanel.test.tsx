import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { readBoard, writeBoard, type BoardThread } from "../../services/tauri";
import { BoardPanel } from "./BoardPanel";

vi.mock("../../services/tauri", () => ({ readBoard: vi.fn(), writeBoard: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

test("a failed board load names the error instead of staying on Loading", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const workspace = { id: "repo", name: "Checkout", path: "/repo", connected: false, settings: { sidebarCollapsed: false } };
  vi.mocked(readBoard).mockRejectedValue(new Error("board store is unreadable"));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<BoardPanel
      workspaces={[workspace]} activeWorkspaceId="repo" teamAvailable={false} isTop
      onClose={vi.fn()} onOpenTeamService={vi.fn()} onDraftAgent={vi.fn()}
    />));
    expect(host.textContent).toContain("board store is unreadable");
    expect(host.textContent).not.toContain("Loading board");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("opens a workspace task, claims it, and hands the thread to the isolated-agent draft", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const actor = { id: "desktop", label: "Local operator" };
  const workspace = { id: "repo", name: "Checkout", path: "/repo", connected: false, settings: { sidebarCollapsed: false } };
  let thread: BoardThread = {
    id: "thread", revision: 1, title: "Inspect the build",
    root: { id: "root", author: actor, body: "Check the packaged bundle.", createdAtMs: 1 },
    replies: [], task: { state: "ready" }, updatedAtMs: 1,
  };
  vi.mocked(readBoard).mockImplementation(async () => ({ actor, threads: [thread] }));
  vi.mocked(writeBoard).mockImplementation(async () => {
    thread = { ...thread, revision: 2, task: { state: "claimed", author: actor, expiresAtMs: Date.now() + 900000 } };
    return { thread };
  });
  const draft = vi.fn(async () => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const button = (label: string) => {
    const match = Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
    if (!match) throw new Error(`Missing button: ${label}`);
    return match;
  };
  try {
    await act(async () => root.render(<BoardPanel
      workspaces={[workspace]} activeWorkspaceId="repo" teamAvailable={false} isTop
      onClose={vi.fn()} onOpenTeamService={vi.fn()} onDraftAgent={draft}
    />));
    await act(async () => button("Inspect the build").click());
    expect(host.textContent).toContain("Check the packaged bundle.");
    expect(readBoard).toHaveBeenCalledWith("repo", false, "thread");
    await act(async () => button("Claim task").click());
    expect(writeBoard).toHaveBeenCalledWith("repo", false, { action: "claim", threadId: "thread", revision: 1 });
    await act(async () => button("Draft isolated agent").click());
    expect(draft).toHaveBeenCalledWith(workspace, thread);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
