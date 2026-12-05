/**
 * The feedback layer: renders tiered bundles as toasts, number pops, and
 * island pulses. Motion respects the feedbackStrength setting and the OS
 * reduced-motion preference; content (toast text, announcements) survives
 * "reduced" so information is never dropped, only motion.
 *
 * Every effect returns to rest (game-feel rule): pops are one-shot CSS
 * animations, pulses remove themselves on animation end, and toasts expire.
 */

import { useEffect, useRef, useState } from "react";
import { subscribeFeedback, type FeedbackPayload } from "./feedbackBus";
import { bundleFor, type FeedbackStrength } from "./feedbackTiers";

export type { FeedbackStrength };

const TOAST_MS = 5200;
const MAX_TOASTS = 3;
const MAX_POPS = 12;

type Toast = { id: number; label: string; tier: "medium" | "large" };
type Pop = { id: number; label: string; workspaceId: string };

export function FeedbackLayer({ strength }: { strength: FeedbackStrength }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pops, setPops] = useState<Pop[]>([]);
  const [pulse, setPulse] = useState<{ id: number; kind: string; workspaceId: string } | null>(null);
  const strengthRef = useRef(strength);
  strengthRef.current = strength;

  useEffect(() => {
    return subscribeFeedback((payload: FeedbackPayload) => {
      const strength = strengthRef.current;      const bundle = bundleFor(payload.tier, payload.event);
      if (bundle.toast && payload.tier !== "small" && strength !== "off") {        const toast: Toast = {
          id: payload.id,
          label: bundle.announcement ?? payload.event.label ?? payload.event.kind,
          tier: payload.tier,
        };
        setToasts((prev) => [...prev.slice(-MAX_TOASTS + 1), toast]);
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((entry) => entry.id !== toast.id));
        }, TOAST_MS);
      }
      if (payload.tier === "large" && bundle.numberPop && strength === "full") {
        const pop: Pop = {
          id: payload.id,
          label: bundle.numberPop,
          workspaceId: payload.event.workspaceId ?? "",
        };
        setPops((prev) => [...prev.slice(-MAX_POPS + 1), pop]);
        window.setTimeout(() => {
          setPops((prev) => prev.filter((entry) => entry.id !== pop.id));
        }, 1800);
      }
      if (bundle.islandPulse !== "none" && strength === "full") {
        setPulse({
          id: payload.id,
          kind: bundle.islandPulse,
          workspaceId: payload.event.workspaceId ?? "",
        });
      }
    });
  }, []);

  const latestPulse = pulse;

  return (
    <>
      <div className="cc-feedback-toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`cc-feedback-toast cc-feedback-toast--${toast.tier}`}
          >
            {toast.label}
          </div>
        ))}
      </div>
      {strength === "full"
        ? pops.map((pop) => (
            <div
              key={pop.id}
              className="cc-feedback-pop"
              data-workspace={pop.workspaceId}
            >
              {pop.label}
            </div>
          ))
        : null}
      {latestPulse && strength === "full" ? (
        <div
          key={latestPulse.id}
          className={`cc-feedback-pulse cc-feedback-pulse--${latestPulse.kind}`}
          data-workspace={latestPulse.workspaceId}
          onAnimationEnd={() => setPulse(null)}
        />
      ) : null}
    </>
  );
}
