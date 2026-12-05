import { invoke } from "./tauriInvoke";

export type BoardAuthor = { id: string; label: string };
export type BoardMessage = { id: string; author: BoardAuthor; body: string; createdAtMs: number };
export type BoardTask =
  | { state: "ready" }
  | { state: "claimed"; author: BoardAuthor; expiresAtMs: number }
  | { state: "completed"; author: BoardAuthor; summary: string; completedAtMs: number };

export type BoardThread = {
  id: string;
  revision: number;
  title: string;
  root: BoardMessage;
  replies: BoardMessage[];
  task: BoardTask | null;
  updatedAtMs: number;
};

export type BoardAction =
  | { action: "create"; requestId: string; title: string; body: string; task: boolean }
  | { action: "reply"; threadId: string; requestId: string; body: string }
  | { action: "claim" | "renew" | "release"; threadId: string; revision: number }
  | { action: "complete"; threadId: string; revision: number; summary: string };

export function readBoard(workspaceId: string, team: boolean, threadId?: string) {
  return invoke<{ actor: BoardAuthor; threads: BoardThread[] }>("read_board", {
    workspaceId,
    team,
    threadId: threadId ?? null,
  });
}

export function writeBoard(workspaceId: string, team: boolean, action: BoardAction) {
  return invoke<{ thread: BoardThread }>("write_board", { workspaceId, team, action });
}
