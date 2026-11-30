import { useEffect, useState } from "react";

import type { DictationSessionState } from "../types";

const BAR_COUNT = 7;
const GAP_PX = 2.5;
const METER_INNER_H = 14;
const METER_INNER_W = 56;

type DictationMeterWaveformProps = {
  /** 0..1, shaped like Axel / Swift `DictationMeterWaveform` (boosted input level). */
  level: number;
  sessionState: DictationSessionState;
};

/**
 * Parity with Axel `DictationMeterWaveform`: 7 soft bars, dome × ripple, accent-tinted fill.
 */
export function DictationMeterWaveform({ level, sessionState }: DictationMeterWaveformProps) {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setReducedMotion(mq.matches);
    };
    update();
    mq.addEventListener("change", update);
    return () => {
      mq.removeEventListener("change", update);
    };
  }, []);

  const v = sessionState === "listening" ? Math.max(0, Math.min(1, level)) : 0;
  const boosted = Math.min(1, Math.max(0, v) ** 0.88 * 1.05);
  const innerW = METER_INNER_W - GAP_PX * (BAR_COUNT - 1);
  const barW = Math.max(1.5, innerW / BAR_COUNT);

  const listening = sessionState === "listening";

  return (
    <div
      className="dictation-meter-waveform"
      data-listening={listening ? "true" : undefined}
      role="img"
      aria-label={listening ? "Input level" : "Dictation level idle"}
    >
      <div
        className="dictation-meter-waveform__inner"
        style={{ width: METER_INNER_W, height: METER_INNER_H, gap: GAP_PX }}
      >
        {Array.from({ length: BAR_COUNT }, (_, i) => {
          const t = BAR_COUNT <= 1 ? 0.5 : i / (BAR_COUNT - 1);
          const dome = Math.sin(Math.PI * t);
          const ripple = 0.58 + 0.42 * Math.sin(t * Math.PI * 3 + boosted * 4.5);
          let amp = 0.1 + 0.9 * boosted * dome * ripple;
          if (reducedMotion) {
            amp = 0.12 + 0.55 * boosted;
          }
          const barH = Math.max(2, METER_INNER_H * Math.max(0.08, Math.min(1, amp)));
          const fillOpacity = 0.4 + 0.52 * Math.min(1, Math.max(0, amp));
          return (
            <span
              key={i}
              className="dictation-meter-waveform__bar"
              style={{
                width: barW,
                height: barH,
                borderRadius: barW * 0.45,
                opacity: fillOpacity,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export { BAR_COUNT, GAP_PX, METER_INNER_W, METER_INNER_H };
