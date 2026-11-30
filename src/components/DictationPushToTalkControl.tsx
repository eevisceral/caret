import { DictationMeterWaveform } from "./DictationMeterWaveform";
import { dictationChordDisplayLabel } from "../utils/dictationChordLabel";
import type { DictationSessionState } from "../types";
import { CaretDotLoader } from "./CaretDotLoader";

export type DictationPushToTalkControlProps = {
  sessionState: DictationSessionState;
  /** 0..1 live level while `listening` (from Tauri `dictation` level events). */
  inputLevel: number;
  /** When true, model is missing or errored — show mic-slash and block record. */
  modelBlocked: boolean;
  disabled: boolean;
  onStart: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  onCancel: () => void | Promise<void>;
};

/**
 * Toggle dictation: click the control (or **⌃⌥Space** / **⌃⌥;** — **Ctrl+Alt+** on Windows) to start; **Stop** or the same to finish; **Cancel** or **Esc** to abort. If **Space** does nothing, macOS may be using **⌃⌥Space** for *Input Sources*; use **⌃⌥;** or change that system shortcut.
 * Processing shows the Caret dot-matrix loader.
 */
export function DictationPushToTalkControl({
  sessionState,
  inputLevel,
  modelBlocked,
  disabled,
  onStart,
  onStop,
  onCancel,
}: DictationPushToTalkControlProps) {
  const keyLabel = dictationChordDisplayLabel();
  const processing = sessionState === "processing";
  const listening = sessionState === "listening";
  const startHelp = `Start: click or ${keyLabel} · Finish: Stop or ${keyLabel} · Esc cancels while recording.`;
  const blockedTitle = `Model missing or error. Open Session → Dictation to set up voice model. Shortcut: ${keyLabel}.`;

  if (processing) {
    return (
      <div className="dictation-ptt dictation-ptt--process" aria-live="polite" title="Transcribing…">
        <div className="dictation-ptt__loader">
          <CaretDotLoader size="xs" ariaLabel="Transcribing" />
        </div>
      </div>
    );
  }

  if (listening) {
    return (
      <div
        className="dictation-ptt dictation-ptt--live"
        role="group"
        aria-label="Recording: discard or done"
      >
        <div className="dictation-ptt__meter-wrap" title="Input level">
          <div className="dictation-ptt__meter-well">
            <DictationMeterWaveform level={inputLevel} sessionState={sessionState} />
          </div>
        </div>
        <button
          type="button"
          className="dictation-ptt__cancel"
          title="Discard (Esc)"
          aria-label="Discard recording"
          onClick={() => {
            void onCancel();
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
        <button
          type="button"
          className="dictation-ptt__stop"
          title="Insert text"
          aria-label="Stop and insert text"
          onClick={() => {
            void onStop();
          }}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <rect x="7" y="7" width="10" height="10" rx="1.2" />
          </svg>
        </button>
      </div>
    );
  }

  if (modelBlocked) {
    return (
      <div
        className="dictation-ptt dictation-ptt--blocked"
        title={blockedTitle}
        role="status"
        aria-label="Dictation unavailable. Model missing or error. Open Session options to set up voice model."
      >
        <span className="dictation-ptt__icon dictation-ptt__icon--muted" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="m3 3 18 18M9 9v3a3 3 0 0 0 5.12 2.12M7 7v0a5 5 0 0 0 5.5 5.5M5 3h14M12 19v2M8.5 6.5 15.5 13.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </span>
      </div>
    );
  }

  return (
    <button
      type="button"
      className="dictation-ptt dictation-ptt--start"
      aria-label="Voice dictation"
      title={startHelp}
      disabled={disabled}
      onClick={() => {
        if (disabled) {
          return;
        }
        void onStart();
      }}
    >
      <span className="dictation-ptt__icon" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5 10v1a7 7 0 0 0 6 6.92V20H8v2h8v-2h-3v-2.08A7 7 0 0 0 19 11v-1"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </button>
  );
}
