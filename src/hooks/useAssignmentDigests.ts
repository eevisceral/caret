/**
 * Digest grouping for proactive bot notifications (game-loop-roadmap §6G).
 *
 * Red lines honored: only "needs you" events notify (escalations and failed
 * repair runs) — healthy silent runs never ping; bursts group into one
 * digest so the operator is not spammed; every notification names the bot
 * and states the evidence. macOS notifications cannot carry buttons, so the
 * three one-keystroke responses (resume / raise bound / retire) live on the
 * escalation card in the assignments panel, which the notification sends
 * the operator to.
 */

import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { sendNotification } from "../services/tauri";
import { escalationNotification } from "../utils/botIdentity";
import { pirateAgentFallbackLabel } from "../utils/pirateAgentIdentity";
import type { SchedulerTickOutcome } from "../services/tauri/cursorIpc";

const DIGEST_WINDOW_MS = 10 * 60 * 1000;
const DIGEST_THRESHOLD = 3;

type NeedsYouEvent = {
  atMs: number;
  botName: string;
  assignmentName: string;
  exhaustedCount: number;
};

/** A stable bot name without needing the full assignment record. */
function pirateName(assignmentId: string, workspaceName: string): string {
  return pirateAgentFallbackLabel({
    threadId: assignmentId,
    workspaceId: "",
    workspaceName,
  });
}

export function useAssignmentDigests(workspaceNames: Record<string, string>): void {
  const pendingRef = useRef<NeedsYouEvent[]>([]);
  const namesRef = useRef(workspaceNames);
  namesRef.current = workspaceNames;

  useEffect(() => {
    let disposed = false;
    void listen<{
      assignmentId: string;
      assignmentName: string;
      workspaceId: string;
      outcome: SchedulerTickOutcome;
    }>("scheduler-tick", (event) => {
      if (disposed) return;
      const outcome = event.payload?.outcome;
      if (!outcome) return;
      const failed = outcome.resolved.some((resolved) => !resolved.succeeded);
      const escalated = outcome.exhausted.length > 0;
      if (!failed && !escalated) {
        return; // healthy runs stay silent
      }
      const workspaceName =
        namesRef.current[event.payload?.workspaceId ?? ""] ??
        event.payload?.workspaceId ??
        "";
      const botName = pirateName(
        event.payload?.assignmentId ?? "",
        workspaceName,
      );
      pendingRef.current.push({
        atMs: Date.now(),
        botName,
        assignmentName: event.payload?.assignmentName ?? "",
        exhaustedCount: Math.max(1, outcome.exhausted.length),
      });
      const now = Date.now();
      pendingRef.current = pendingRef.current.filter(
        (entry) => now - entry.atMs <= DIGEST_WINDOW_MS,
      );
      if (pendingRef.current.length >= DIGEST_THRESHOLD) {
        const bots = [...new Set(pendingRef.current.map((entry) => entry.botName))];
        const name = bots.length === 1 ? bots[0] : `${bots.length} bots`;
        void sendNotification(
          `${name} need${bots.length === 1 ? "s" : ""} a decision`,
          `${pendingRef.current.length} standing-order problems in the last 10 minutes. Open Caret to review.`,
        );
        pendingRef.current = [];
        return;
      }
      const latest = pendingRef.current.at(-1);
      if (latest) {
        const note = escalationNotification(
          latest.botName,
          latest.assignmentName,
          latest.exhaustedCount,
        );
        void sendNotification(note.title, note.body);
      }
    });
    return () => {
      disposed = true;
    };
  }, []);
}
