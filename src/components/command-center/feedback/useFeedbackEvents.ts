/**
 * Feeds the feedback bus from real events (game-ui-ux: event-driven HUD,
 * never polling): app-server events (run outcomes) and scheduler ticks
 * (assignment outcomes). Local action results emit directly at their sites.
 */

import { useEffect } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { emitFeedback, setFeedbackStrength } from "./feedbackBus";
import {
  feedbackEventsFromTick,
  tierForThreadEvent,
  type FeedbackStrength,
} from "./feedbackTiers";
import { isMissingTauriInvokeError } from "@services/tauri/shared";
import type { SchedulerTickOutcome } from "@services/tauri/cursorIpc";

type AppServerEventEnvelope = {
  workspace_id: string;
  message: { method?: string; params?: { threadId?: string; outcome?: string } };
};

const EMPTY_TICK: SchedulerTickOutcome = {
  scheduled: [],
  dispatched: [],
  resolved: [],
  exhausted: [],
  notes: [],
};

export function useFeedbackEvents(strength: FeedbackStrength): void {
  useEffect(() => {
    setFeedbackStrength(strength);
  }, [strength]);

  useEffect(() => {
    const unlisteners: UnlistenFn[] = [];
    let cancelled = false;
    void (async () => {
      try {
        const unlistenServer = await listen<AppServerEventEnvelope>(
          "app-server-event",
          (event) => {
            const message = event.payload?.message;
            if (!message?.method) {
              return;
            }
            const tier = tierForThreadEvent(message.method, message.params?.outcome);
            if (!tier) {
              return;
            }
            emitFeedback(tier, {
              kind: message.method,
              label:
                message.params?.outcome === "finished" ? "Run finished" : "Run needs attention",
              threadId: message.params?.threadId,
              workspaceId: event.payload?.workspace_id,
            });
          },
        );
        if (cancelled) {
          unlistenServer();
          return;
        }
        unlisteners.push(unlistenServer);
        const unlistenTick = await listen<{
          assignmentId: string;
          assignmentName: string;
          outcome: SchedulerTickOutcome;
        }>("scheduler-tick", (event) => {
          for (const feedback of feedbackEventsFromTick(
            event.payload?.assignmentName ?? "A standing order",
            event.payload?.outcome ?? EMPTY_TICK,
          )) {
            emitFeedback(feedback.kind === "assignment_escalated" ? "large" : "small", feedback);
          }
        });
        if (cancelled) {
          unlistenTick();
          return;
        }
        unlisteners.push(unlistenTick);
      } catch (error) {
        if (!isMissingTauriInvokeError(error)) {
          console.warn("Feedback event wiring failed.", { error });
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, []);
}
