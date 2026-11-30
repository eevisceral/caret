import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { memo, useEffect, useRef } from "react";
import { useDataTheme } from "../hooks/useDataTheme";
import {
  closeTerminalSession,
  openTerminalSession,
  resizeTerminalSession,
  writeTerminalSession,
} from "../services/tauri";
import { isMissingTauriInvokeError } from "../services/tauri/shared";

import "@xterm/xterm/css/xterm.css";

const RESIZE_DEBOUNCE_MS = 100;
const MIN_FIT_W = 40;
const MIN_FIT_H = 24;

type TerminalXtermViewProps = {
  workspaceId: string;
  terminalId: string;
  isActive: boolean;
  /** When false, the debug panel is showing Log (or the strip is hidden) — skip fit/resize until true. */
  panelVisible?: boolean;
  onRegister: (id: string, term: Terminal | null) => void;
  onOpened?: () => void;
  onOpenError?: (message: string) => void;
};

function resolveTerminalFontSizePx(host: HTMLElement, fallback: number): number {
  const win = host.ownerDocument.defaultView;
  if (!win) {
    return fallback;
  }
  const probe = host.ownerDocument.createElement("span");
  probe.setAttribute("data-caret-xterm-fs", "1");
  probe.style.cssText = `box-sizing:border-box;position:absolute;left:-9999px;top:0;pointer-events:none;opacity:0;border:0;padding:0;margin:0;white-space:pre;font-size:var(--terminal-font-size, 12px);font-family:var(--terminal-font-family, ui-monospace, monospace);`;
  host.appendChild(probe);
  const raw = win.getComputedStyle(probe).fontSize;
  host.removeChild(probe);
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function pickCssVar(el: Element, name: string, fallback: string): string {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * xterm's internal parser only accepts a subset of CSS color syntax. `color-mix` / `oklch` / raw
 * custom-property strings often fail `toColor()` — then the theme **background** falls back to
 * `#000000` and xterm 6 sets that on `.xterm-scrollable-element` (a full-height strip on the right).
 * Resolve through the real cascade so we pass `rgb() / rgba() / #rrggbb` that always parse.
 */
function resolvePaintForXterm(
  host: HTMLElement,
  setPaint: (probe: HTMLSpanElement) => void,
  fallback: string,
  channel: "background" | "color",
): string {
  const win = host.ownerDocument.defaultView;
  if (!win) {
    return fallback;
  }
  const probe = host.ownerDocument.createElement("span");
  probe.setAttribute("data-caret-xterm-cs", "1");
  probe.style.cssText =
    "box-sizing:border-box;position:absolute;left:-9999px;top:0;pointer-events:none;opacity:0;border:0;padding:0;margin:0;width:1px;height:1px;overflow:hidden;";
  setPaint(probe);
  host.appendChild(probe);
  const cs = win.getComputedStyle(probe);
  const raw = channel === "background" ? cs.backgroundColor : cs.color;
  host.removeChild(probe);
  if (!raw || raw === "rgba(0, 0, 0, 0)" || (channel === "background" && raw === "transparent")) {
    return fallback;
  }
  return raw;
}

function resolveArbitraryColorForXterm(
  host: HTMLElement,
  backgroundOrColor: { kind: "background" | "color"; value: string },
  fallback: string,
): string {
  return resolvePaintForXterm(
    host,
    (p) => {
      if (backgroundOrColor.kind === "background") {
        p.style.setProperty("background-color", backgroundOrColor.value);
      } else {
        p.style.setProperty("color", backgroundOrColor.value);
      }
    },
    fallback,
    backgroundOrColor.kind === "background" ? "background" : "color",
  );
}

const FALLBACK = {
  dark: {
    bg: "#1a1a1a",
    fg: "#e4e4e4",
    selection: "rgba(0, 180, 200, 0.28)",
  },
  light: {
    /* Chart-paper family — matches `themes.light` grain if cascade fails */
    bg: "rgb(250, 248, 244)",
    fg: "rgb(55, 52, 48)",
    selection: "rgba(201, 162, 72, 0.14)",
  },
} as const;

function applyXtermTheme(
  term: Terminal,
  surfaceEl: Element,
  dataTheme: "light" | "dark",
) {
  const host = surfaceEl as HTMLElement;
  const fb = dataTheme === "light" ? FALLBACK.light : FALLBACK.dark;

  const bg = resolveArbitraryColorForXterm(
    host,
    { kind: "background", value: "var(--terminal-background)" },
    fb.bg,
  );
  const fg = resolveArbitraryColorForXterm(
    host,
    { kind: "color", value: "var(--terminal-foreground)" },
    fb.fg,
  );
  const cursor = resolveArbitraryColorForXterm(
    host,
    { kind: "color", value: "var(--terminal-cursor)" },
    fg,
  );
  const selection = resolveArbitraryColorForXterm(
    host,
    { kind: "background", value: "var(--terminal-selection)" },
    fb.selection,
  );

  const sb = resolveArbitraryColorForXterm(
    host,
    {
      kind: "background",
      value:
        "color-mix(in srgb, var(--terminal-foreground) 28%, var(--terminal-background) 72%)",
    },
    dataTheme === "light" ? "rgba(100, 96, 88, 0.38)" : "rgba(140, 140, 140, 0.35)",
  );
  const sbh = resolveArbitraryColorForXterm(
    host,
    {
      kind: "background",
      value:
        "color-mix(in srgb, var(--terminal-foreground) 38%, var(--terminal-background) 62%)",
    },
    dataTheme === "light" ? "rgba(100, 96, 88, 0.48)" : "rgba(160, 160, 160, 0.42)",
  );
  const sba = resolveArbitraryColorForXterm(
    host,
    {
      kind: "background",
      value:
        "color-mix(in srgb, var(--terminal-foreground) 45%, var(--terminal-background) 55%)",
    },
    dataTheme === "light" ? "rgba(100, 96, 88, 0.55)" : "rgba(170, 170, 170, 0.5)",
  );

  const font = pickCssVar(
    surfaceEl,
    "--terminal-font-family",
    "ui-monospace, SFMono-Regular, Menlo, monospace",
  );
  term.options.fontFamily = font;
  term.options.fontSize = resolveTerminalFontSizePx(host, 12);
  const base = {
    background: bg,
    foreground: fg,
    cursor,
    selectionBackground: selection,
    overviewRulerBorder: bg,
    scrollbarSliderBackground: sb,
    scrollbarSliderHoverBackground: sbh,
    scrollbarSliderActiveBackground: sba,
  };

  if (dataTheme === "light") {
    const ansi = (css: string, hex: string) =>
      resolveArbitraryColorForXterm(
        host,
        { kind: "color", value: css },
        hex,
      );
    term.options.theme = {
      ...base,
      black: ansi("oklch(38% 0.02 82)", "#4d4a45"),
      red: ansi("oklch(46% 0.1 25)", "#9a3b32"),
      green: ansi("oklch(42% 0.07 150)", "#3d6b4a"),
      yellow: ansi("oklch(48% 0.08 80)", "#7a6a38"),
      blue: ansi("oklch(40% 0.06 255)", "#3d4d7a"),
      magenta: ansi("oklch(44% 0.07 320)", "#6b4a6b"),
      cyan: ansi("oklch(40% 0.05 200)", "#3d5c66"),
      white: ansi("oklch(72% 0.012 82)", "#b0aca4"),
      brightBlack: ansi("oklch(50% 0.015 82)", "#6b6760"),
      brightRed: ansi("oklch(50% 0.12 25)", "#b5453d"),
      brightGreen: ansi("oklch(48% 0.09 150)", "#4a7a5a"),
      brightYellow: ansi("oklch(58% 0.1 85)", "#9a8a48"),
      brightBlue: ansi("oklch(48% 0.08 255)", "#5a6a9a"),
      brightMagenta: ansi("oklch(50% 0.1 320)", "#8a5a8a"),
      brightCyan: ansi("oklch(48% 0.08 200)", "#4a6a7a"),
      brightWhite: ansi("oklch(28% 0.02 82)", "#2e2b28"),
    };
  } else {
    term.options.theme = { ...base };
  }
}

function TerminalXtermViewInner({
  workspaceId,
  terminalId,
  isActive,
  panelVisible = true,
  onRegister,
  onOpened,
  onOpenError,
}: TerminalXtermViewProps) {
  const dataTheme = useDataTheme();
  const clipRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const panelVisibleRef = useRef(panelVisible);
  panelVisibleRef.current = panelVisible;
  const resizeTRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Re-tint xterm when document theme (light / dark) changes.
  useEffect(() => {
    const t = termRef.current;
    const el = rootRef.current;
    if (t && el) {
      applyXtermTheme(t, el, dataTheme);
      if (t.rows > 0) {
        t.refresh(0, t.rows - 1);
      }
    }
  }, [dataTheme]);

  useEffect(() => {
    const surface = rootRef.current;
    const clip = clipRef.current;
    if (!surface || !clip) {
      return;
    }
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      fontSize: 12,
    });
    applyXtermTheme(term, surface, dataTheme);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(surface);
    termRef.current = term;
    fitRef.current = fit;
    onRegister(terminalId, term);

    const onData = (d: string) => {
      void writeTerminalSession(workspaceId, terminalId, d).catch((err) => {
        if (!isMissingTauriInvokeError(err)) {
          term.write(
            `\r\n\x1b[31m[terminal] write failed: ${String((err as Error)?.message ?? err)}\x1b[0m\r\n`,
          );
        }
      });
    };
    term.onData(onData);

    const doFit = () => {
      const t = termRef.current;
      const f = fitRef.current;
      if (!t || !f) {
        return;
      }
      if (!panelVisibleRef.current) {
        return;
      }
      const w = clip.clientWidth;
      const h = clip.clientHeight;
      if (w < MIN_FIT_W || h < MIN_FIT_H) {
        return;
      }
      try {
        f.fit();
        if (t.cols < 1 || t.rows < 1) {
          return;
        }
        void resizeTerminalSession(workspaceId, terminalId, t.cols, t.rows);
      } catch {
        // layout not ready
      }
    };

    let cancelled = false;
    (async () => {
      try {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        doFit();
        await openTerminalSession(workspaceId, terminalId, term.cols, term.rows);
        if (cancelled) {
          return;
        }
        onOpened?.();
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e);
          onOpenError?.(msg);
          term.write(`\x1b[31m${msg}\x1b[0m\r\n`);
        }
      }
    })();

    // Observe the stable flex **clip** (not the xterm root) so internal canvas updates
    // do not feed a width-collapse feedback loop into ResizeObserver.
    const ro = new ResizeObserver(() => {
      if (resizeTRef.current) {
        clearTimeout(resizeTRef.current);
      }
      resizeTRef.current = setTimeout(() => {
        resizeTRef.current = null;
        doFit();
      }, RESIZE_DEBOUNCE_MS);
    });
    ro.observe(clip);

    return () => {
      cancelled = true;
      if (resizeTRef.current) {
        clearTimeout(resizeTRef.current);
      }
      onRegister(terminalId, null);
      termRef.current = null;
      fitRef.current = null;
      ro.disconnect();
      term.dispose();
      void closeTerminalSession(workspaceId, terminalId).catch(() => undefined);
    };
    // Theme changes: `applyXtermTheme` in the separate effect — do not dispose the session here.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one mount per session; theme is updated elsewhere
  }, [onOpenError, onOpened, onRegister, terminalId, workspaceId]);

  // Tab / Log view switch: `requestAnimationFrame`×2 so layout (incl. `display: none` on Log) has settled.
  useEffect(() => {
    if (!panelVisible) {
      return;
    }
    let cancelled = false;
    const id0 = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (cancelled) {
          return;
        }
        const term = termRef.current;
        const fit = fitRef.current;
        const clip = clipRef.current;
        if (!term || !fit || !clip) {
          return;
        }
        if (clip.clientWidth < MIN_FIT_W || clip.clientHeight < MIN_FIT_H) {
          return;
        }
        try {
          fit.fit();
          if (term.cols < 1 || term.rows < 1) {
            return;
          }
          void resizeTerminalSession(workspaceId, terminalId, term.cols, term.rows);
        } catch {
          // layout not ready
        }
        if (isActive) {
          term.focus();
        }
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(id0);
    };
  }, [isActive, panelVisible, terminalId, workspaceId]);

  return (
    <div className="terminal-xterm-clip" ref={clipRef}>
      <div className="terminal-surface" ref={rootRef} data-caret-debug-terminal="true" />
    </div>
  );
}

/** `memo` limits re-renders from parent (debug panel) when only unrelated UI churns. */
export const TerminalXtermView = memo(TerminalXtermViewInner);
