import type { CSSProperties, ReactNode } from "react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { isMacPlatform } from "../../utils/platformPaths";

export const DECK_FIRST_RUN_KEY = "caret.deckFirstRun.v1";
/** Legacy key from when the command-center shell was named “theater”; still honored on read. */
const LEGACY_THEATER_FIRST_RUN_KEY = "caret.theaterFirstRun.v1";
const MAP_TUTORIAL_CARD_KEY = "caret.commandCenter.tutorialDismissed.v1";

export function readDeckFirstRunDone(): boolean {
  try {
    if (window.localStorage.getItem(DECK_FIRST_RUN_KEY) === "1") {
      return true;
    }
    if (window.localStorage.getItem(LEGACY_THEATER_FIRST_RUN_KEY) === "1") {
      return true;
    }
    if (window.localStorage.getItem(MAP_TUTORIAL_CARD_KEY) === "1") {
      window.localStorage.setItem(DECK_FIRST_RUN_KEY, "1");
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Marks first-run deck tour and the legacy center-card tutorial as seen. */
export function writeDeckFirstRunDone(): void {
  try {
    window.localStorage.setItem(DECK_FIRST_RUN_KEY, "1");
    window.localStorage.removeItem(LEGACY_THEATER_FIRST_RUN_KEY);
    window.localStorage.setItem(MAP_TUTORIAL_CARD_KEY, "1");
  } catch {
    /* ignore */
  }
}

export type OnboardingLayoutHint = {
  eventLogExpanded: boolean;
  treePanelOpen: boolean;
  threadDockExpanded: boolean;
};

type CoachTarget = "map-stage" | "tree-panel" | "thread-dock" | "event-log";

type CoachStep = {
  target: CoachTarget | null;
  /** When set, used instead of data-cc-onboarding (e.g. React Flow minimap panel). */
  targetSelector?: string;
  /** Spotlight top aligns with map canvas (below island strip), not the inspector band. */
  clipBelowIsland?: boolean;
  /**
   * Map step: frame the sea from the island seam through the bottom of the flow wrap
   * (avoids hugging the full .cc-flow-wrap rect under the floating island).
   */
  tightMapSpotlight?: boolean;
  /** Optional corner radius for the focus ring (px) when `ringBorderRadius` is not set. */
  ringRadiusPx?: number;
  /** CSS `border-radius` for the focus ring (matches asymmetric panel corners). */
  ringBorderRadius?: string;
  /**
   * Where to park the dialog: default follows the highlight (can overlap side panels);
   * `viewport-center` keeps the card in the safe middle (Changes, log rail, minimap steps).
   */
  cardPlacement?: "follow-highlight" | "viewport-center";
  /** Optional extra nodes (e.g. resize handle) unioned into one highlight rect with the primary target. */
  highlightUnionSelectors?: string[];
  layout: OnboardingLayoutHint;
  kicker: string;
  title: string;
  body: ReactNode;
};

const BASE_LAYOUT: OnboardingLayoutHint = {
  eventLogExpanded: false,
  treePanelOpen: false,
  threadDockExpanded: true,
};

const STEPS: CoachStep[] = [
  {
    target: null,
    cardPlacement: "viewport-center",
    layout: { ...BASE_LAYOUT },
    kicker: "First run",
    title: "Run an agent on your project",
    body: (
      <p>
        A workspace is a project folder. Add one, then send the first message. The tour can wait.
      </p>
    ),
  },
  {
    target: "map-stage",
    tightMapSpotlight: true,
    ringRadiusPx: 10,
    layout: { ...BASE_LAYOUT },
    kicker: "Map",
    title: "Your command deck",
    body: (
      <p>
        Each island is a workspace. Click it to work there. Right-click the sea to add another.
      </p>
    ),
  },
  {
    target: null,
    targetSelector: '[data-cc-onboarding="deck-island"]',
    ringBorderRadius: "var(--cc-panel-squircle-r)",
    layout: { ...BASE_LAYOUT },
    kicker: "Island",
    title: "Changes, Agent, Triage",
    body: (
      <p>
        This row opens the three panels.{" "}
        <kbd className="cc-map-onboarding-kbd">{isMacPlatform() ? "⌘D" : "Ctrl+D"}</kbd> Changes,{" "}
        <kbd className="cc-map-onboarding-kbd">{isMacPlatform() ? "⌘G" : "Ctrl+G"}</kbd> Agent,{" "}
        <kbd className="cc-map-onboarding-kbd">{isMacPlatform() ? "⌘L" : "Ctrl+L"}</kbd> Triage.
      </p>
    ),
  },
  {
    target: "tree-panel",
    ringBorderRadius: "0",
    highlightUnionSelectors: [".cc-tree-panel-resizer"],
    cardPlacement: "viewport-center",
    layout: { eventLogExpanded: false, treePanelOpen: true, threadDockExpanded: true },
    kicker: "Changes",
    title: "What changed",
    body: (
      <p>Files and history for the workspace you have open. Commit from this panel.</p>
    ),
  },
  {
    target: "thread-dock",
    ringBorderRadius: "0",
    layout: { eventLogExpanded: false, treePanelOpen: false, threadDockExpanded: true },
    kicker: "Agent",
    title: "Send the message",
    body: (
      <p>
        The conversation for this workspace is here.{" "}
        <kbd className="cc-map-onboarding-kbd">{isMacPlatform() ? "⌘N" : "Ctrl+N"}</kbd> starts another
        agent.
      </p>
    ),
  },
  {
    target: "event-log",
    ringBorderRadius: "0",
    highlightUnionSelectors: [".cc-event-log-resizer"],
    cardPlacement: "viewport-center",
    layout: { eventLogExpanded: true, treePanelOpen: false, threadDockExpanded: true },
    kicker: "Triage",
    title: "Every agent",
    body: (
      <p>Active, Waiting, and Done. Click a row to jump to that agent. You still write in Agent.</p>
    ),
  },
  {
    target: null,
    targetSelector: '[data-cc-onboarding="minimap"]',
    clipBelowIsland: true,
    ringBorderRadius: "var(--cc-panel-squircle-r)",
    cardPlacement: "viewport-center",
    layout: { ...BASE_LAYOUT },
    kicker: "Radar",
    title: "Minimap",
    body: <p>A small copy of the map. Click a marker to frame that workspace.</p>,
  },
  {
    target: null,
    cardPlacement: "viewport-center",
    layout: { ...BASE_LAYOUT },
    kicker: "Ready",
    title: "You’re set",
    body: (
      <p>
        Add a workspace if the map is empty, then send the first message.{" "}
        <kbd className="cc-map-onboarding-kbd">{isMacPlatform() ? "⌘K" : "Ctrl+K"}</kbd> lists commands.
      </p>
    ),
  },
];

/** Gap between floating island and sea spotlight (inner hole top). */
const MAP_SEA_TOP_INSET_PX = 2;

/**
 * Pixel-aligned hole: floor left/top, ceil right/bottom so the cutout fully covers the target,
 * then clamp to the layout viewport (same space as getBoundingClientRect).
 */
function clampAndSnapHoleRect(l: number, t: number, r: number, b: number, vw: number, vh: number): DOMRect | null {
  const left = Math.max(0, Math.min(Math.floor(l), Math.max(0, vw - 1)));
  const top = Math.max(0, Math.min(Math.floor(t), Math.max(0, vh - 1)));
  const right = Math.min(Math.max(0, vw), Math.max(Math.ceil(r), left + 1));
  const bottom = Math.min(Math.max(0, vh), Math.max(Math.ceil(b), top + 1));
  if (left >= right - 1 || top >= bottom - 1) {
    return null;
  }
  return new DOMRect(left, top, right - left, bottom - top);
}

/** Clear hole in the mask = target bounds intersected with the viewport (+ optional trim below island HUD). */
function computeSpotlightInnerRect(elRect: DOMRect, step: CoachStep, vw: number, vh: number): DOMRect | null {
  const island = document.querySelector(".cc-deck-island");
  const cr = island?.getBoundingClientRect();
  const bottomOfTitleBar = cr?.bottom ?? 56;
  const TOP_LIP = 2;

  let l = elRect.left;
  let t = elRect.top;
  let r = elRect.right;
  let b = elRect.bottom;

  l = Math.max(0, l);
  t = Math.max(TOP_LIP, t);
  r = Math.min(vw, r);
  b = Math.min(vh, b);

  if (step.target === "map-stage" || step.clipBelowIsland) {
    t = Math.max(t, bottomOfTitleBar);
  }
  /* Changes rail / event-log+agents / deck island: full measured bounds. */

  return clampAndSnapHoleRect(l, t, r, b, vw, vh);
}

function computeMapSeaInnerRect(vw: number, vh: number): DOMRect | null {
  const flow = document.querySelector(".cc-flow-wrap");
  if (!flow) {
    return null;
  }
  const fr = flow.getBoundingClientRect();
  const island = document.querySelector(".cc-deck-island");
  const ir = island?.getBoundingClientRect();
  const top = ir ? ir.bottom + MAP_SEA_TOP_INSET_PX : fr.top;
  const l = Math.max(0, fr.left);
  const t = Math.max(2, top);
  const r = Math.min(vw, fr.right);
  const b = Math.min(vh, fr.bottom);
  return clampAndSnapHoleRect(l, t, r, b, vw, vh);
}

/** Highlight box matches the hole exactly; ring is drawn with inset shadow so it isn’t clipped at viewport edges. */
function ringBoxStyle(inner: DOMRect): CSSProperties {
  return {
    top: inner.top,
    left: inner.left,
    width: inner.width,
    height: inner.height,
  };
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Layout viewport size — must match the coordinate space used by getBoundingClientRect() for
 * spotlight clamping. (Visual viewport width/height can differ and skew left/right cutouts.)
 */
function readOnboardingViewport(): { vw: number; vh: number } {
  if (typeof window === "undefined") {
    return { vw: 0, vh: 0 };
  }
  return { vw: window.innerWidth, vh: window.innerHeight };
}

function useOnboardingViewportSize(): { vw: number; vh: number } {
  const [{ vw, vh }, set] = useState(() => readOnboardingViewport());
  useEffect(() => {
    const tick = () => {
      set(readOnboardingViewport());
    };
    tick();
    window.addEventListener("resize", tick);
    return () => {
      window.removeEventListener("resize", tick);
    };
  }, []);
  return { vw, vh };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function resolveSelector(step: CoachStep): string | null {
  if (step.targetSelector) {
    return step.targetSelector;
  }
  if (step.target) {
    return `[data-cc-onboarding="${step.target}"]`;
  }
  return null;
}

/** Bounding box that covers every visible (non-degenerate) element in the list. */
function unionClientRects(elements: Element[]): DOMRect | null {
  let minL = Infinity;
  let minT = Infinity;
  let maxR = -Infinity;
  let maxB = -Infinity;
  let any = false;
  for (const el of elements) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      continue;
    }
    any = true;
    minL = Math.min(minL, r.left);
    minT = Math.min(minT, r.top);
    maxR = Math.max(maxR, r.right);
    maxB = Math.max(maxB, r.bottom);
  }
  if (!any) {
    return null;
  }
  return new DOMRect(minL, minT, maxR - minL, maxB - minT);
}

function useHighlightRect(
  selector: string | null,
  unionSelectors: string[] | undefined,
  stepIndex: number,
  /** Bumps after App/CommandCenter apply tree, dock, and log layout so targets exist in the DOM. */
  layoutRevision: string,
): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const unionKey = unionSelectors?.join("\0") ?? "";

  useLayoutEffect(() => {
    if (!selector) {
      setRect(null);
      return;
    }

    let ro: ResizeObserver | null = null;
    let observedEls: Element[] = [];
    let cancelled = false;
    let rafId = 0;
    let windowListeners = false;

    const update = () => {
      if (cancelled || observedEls.length === 0) {
        return;
      }
      const next = unionClientRects(observedEls);
      if (!next) {
        setRect(null);
        return;
      }
      setRect((prev) => {
        if (
          prev &&
          prev.x === next.x &&
          prev.y === next.y &&
          prev.width === next.width &&
          prev.height === next.height
        ) {
          return prev;
        }
        return new DOMRect(next.x, next.y, next.width, next.height);
      });
    };

    const detach = () => {
      ro?.disconnect();
      ro = null;
      observedEls = [];
      if (windowListeners) {
        window.removeEventListener("resize", update);
        window.removeEventListener("scroll", update, true);
        windowListeners = false;
      }
    };

    const attachTo = (primary: Element, union: Element[]) => {
      detach();
      observedEls = [primary, ...union];
      update();
      ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
      for (const el of observedEls) {
        ro?.observe(el);
      }
      window.addEventListener("resize", update);
      window.addEventListener("scroll", update, true);
      windowListeners = true;
    };

    const tryAttach = (attempt: number) => {
      if (cancelled) {
        return;
      }
      const el = document.querySelector(selector);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width >= 1 && r.height >= 1) {
          const union =
            unionSelectors?.map((s) => document.querySelector(s)).filter((n): n is Element => n != null) ??
            [];
          attachTo(el, union);
          return;
        }
      }
      if (attempt < 14) {
        rafId = requestAnimationFrame(() => tryAttach(attempt + 1));
      } else {
        setRect(null);
      }
    };

    tryAttach(0);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      detach();
    };
  }, [selector, unionKey, unionSelectors, stepIndex, layoutRevision]);

  return rect;
}

function readSquircleRadiusPx(): number {
  if (typeof document === "undefined") {
    return 20;
  }
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--cc-panel-squircle-r")
    .trim();
  if (!raw) {
    return 20;
  }
  if (raw.endsWith("px")) {
    return Math.max(0, parseFloat(raw));
  }
  if (raw.endsWith("rem")) {
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return Math.max(0, parseFloat(raw) * rootPx);
  }
  return 20;
}

/** Rounded spotlight hole must match `border-radius` on `.cc-map-onboarding-highlight` (px). */
function getSpotlightHoleRxPx(meta: CoachStep): number {
  const br = meta.ringBorderRadius ?? `${meta.ringRadiusPx ?? 10}px`;
  if (br === "0") {
    return 0;
  }
  const pxMatch = /^([\d.]+)px\s*$/.exec(br);
  if (pxMatch) {
    return Math.max(0, parseFloat(pxMatch[1]));
  }
  if (br.includes("--cc-panel-squircle") || br.includes("squircle")) {
    return readSquircleRadiusPx();
  }
  return Math.max(0, meta.ringRadiusPx ?? 10);
}

/** `rect` is the final cutout in viewport px (already includes padding and chrome inset). */
const SpotlightMask = memo(function SpotlightMask({
  rect,
  vw,
  vh,
  holeRxPx,
}: {
  rect: DOMRect | null;
  vw: number;
  vh: number;
  holeRxPx: number;
}) {
  const maskIdRaw = useId();
  const maskId = `cc-map-onb-mask-${maskIdRaw.replace(/:/g, "")}`;

  if (!rect || vw === 0) {
    return (
      <>
        <div className="cc-map-onboarding-shade" style={{ inset: 0 }} aria-hidden />
      </>
    );
  }
  const t = Math.max(0, rect.top);
  const l = Math.max(0, rect.left);
  const r = Math.min(vw, rect.left + rect.width);
  const b = Math.min(vh, rect.top + rect.height);
  const w = r - l;
  const h = b - t;
  const rx = holeRxPx > 0 ? Math.min(holeRxPx, w / 2, h / 2) : 0;

  if (rx <= 0) {
    return (
      <>
        <div className="cc-map-onboarding-shade" style={{ top: 0, left: 0, right: 0, height: t }} />
        <div className="cc-map-onboarding-shade" style={{ top: t, left: 0, width: l, height: b - t }} />
        <div className="cc-map-onboarding-shade" style={{ top: t, left: r, right: 0, height: b - t }} />
        <div className="cc-map-onboarding-shade" style={{ top: b, left: 0, right: 0, bottom: 0 }} />
      </>
    );
  }

  return (
    <svg
      className="cc-map-onboarding-spotlight-svg"
      width={vw}
      height={vh}
      viewBox={`0 0 ${vw} ${vh}`}
      aria-hidden
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x={0}
          y={0}
          width={vw}
          height={vh}
        >
          <rect x={0} y={0} width={vw} height={vh} fill="white" />
          <rect x={l} y={t} width={w} height={h} rx={rx} ry={rx} fill="black" />
        </mask>
      </defs>
      <rect
        className="cc-map-onboarding-spotlight-dim"
        x={0}
        y={0}
        width={vw}
        height={vh}
        fill="var(--ds-modal-backdrop)"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
});

/** Estimated card footprint for placement (wrap max-width ~24rem — err wide so we don’t clip). */
const CARD_PLACEHOLDER_H = 280;
const CARD_PLACEHOLDER_W = 320;
/** Slightly wider estimate when centering so narrow viewports reserve enough horizontal space. */
const CARD_PLACEHOLDER_W_SAFE = 352;
const CARD_EDGE_MARGIN_X = 12;
const CARD_EDGE_MARGIN_X_CENTER = 20;
const CARD_EDGE_MARGIN_Y = 12;
const CARD_GAP = 10;

function cardPositionViewportCenter(vw: number, vh: number): { top: number; left: number } {
  const estH = CARD_PLACEHOLDER_H;
  const estW = CARD_PLACEHOLDER_W_SAFE;
  const mx = CARD_EDGE_MARGIN_X_CENTER;
  const my = CARD_EDGE_MARGIN_Y;
  const top = clamp((vh - estH) / 2, my, Math.max(my, vh - estH - my));
  const left = clamp((vw - estW) / 2, mx, Math.max(mx, vw - estW - mx));
  return { top, left };
}

function cardPosition(
  frameRect: DOMRect | null,
  vw: number,
  vh: number,
  placement: "follow-highlight" | "viewport-center",
): { top: number; left: number } {
  if (placement === "viewport-center") {
    return cardPositionViewportCenter(vw, vh);
  }

  const estH = CARD_PLACEHOLDER_H;
  const estW = CARD_PLACEHOLDER_W;
  const mx = CARD_EDGE_MARGIN_X;
  const my = CARD_EDGE_MARGIN_Y;
  const gap = CARD_GAP;

  if (!frameRect) {
    const top = clamp((vh - estH) / 2, my, Math.max(my, vh - estH - my));
    const left = clamp((vw - estW) / 2, mx, Math.max(mx, vw - estW - mx));
    return { top, left };
  }

  const bottom = frameRect.top + frameRect.height;
  const centerX = frameRect.left + frameRect.width / 2;
  let top = bottom + gap;
  if (top + estH > vh - my) {
    top = frameRect.top - estH - gap;
  }
  const veryShort = vh < estH + my * 2 + gap * 2;
  if (veryShort) {
    top = clamp((vh - estH) / 2, my, Math.max(my, vh - estH - my));
  }

  let left = centerX - estW / 2;
  left = clamp(left, mx, Math.max(mx, vw - estW - mx));
  top = clamp(top, my, Math.max(my, vh - estH - my));
  return { top, left };
}

export type MapOnboardingCoachProps = {
  onDismiss: () => void;
  /** Fires when the tour is active and the step index or layout requirements change. */
  onStepChange?: (stepIndex: number, layout: OnboardingLayoutHint) => void;
  /**
   * Include tree open, dock collapsed, and log expanded flags from App so highlights remeasure
   * after the shell commits (coach layout effects run before child panels mount).
   */
  shellLayoutKey: string;
  onAddProject: () => void;
  workspaces: { id: string; name: string }[];
  onPickWorkspace: (id: string) => void;
};

export function MapOnboardingCoach({
  onDismiss,
  onStepChange,
  shellLayoutKey,
  onAddProject,
  workspaces,
  onPickWorkspace,
}: MapOnboardingCoachProps) {
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const meta = STEPS[step] ?? STEPS[0];

  useLayoutEffect(() => {
    onStepChange?.(step, meta.layout);
  }, [step, meta.layout, onStepChange]);

  const highlightSelector = resolveSelector(meta);
  const targetRect = useHighlightRect(
    highlightSelector,
    meta.highlightUnionSelectors,
    step,
    shellLayoutKey,
  );

  const { vw, vh } = useOnboardingViewportSize();
  const frameRect = useMemo(() => {
    if (meta.tightMapSpotlight) {
      return computeMapSeaInnerRect(vw, vh);
    }
    if (!targetRect) {
      return null;
    }
    return computeSpotlightInnerRect(targetRect, meta, vw, vh);
  }, [targetRect, meta, vw, vh]);

  const ringRadiusPx = meta.ringRadiusPx ?? 10;
  const ringBorderRadius = meta.ringBorderRadius ?? `${ringRadiusPx}px`;
  const ringStyle = useMemo(() => {
    if (!frameRect) {
      return null;
    }
    return {
      ...ringBoxStyle(frameRect),
      borderRadius: ringBorderRadius,
    } satisfies CSSProperties;
  }, [frameRect, ringBorderRadius]);
  const placement = meta.cardPlacement ?? "follow-highlight";
  const cardPos =
    placement === "viewport-center" ? null : cardPosition(frameRect, vw, vh, placement);

  const spotlightHoleRxPx = useMemo(() => getSpotlightHoleRxPx(meta), [meta]);

  const finish = useCallback(() => {
    onDismiss();
  }, [onDismiss]);

  const isLast = step >= STEPS.length - 1;

  const goNext = useCallback(() => {
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }, []);

  const goBack = useCallback(() => {
    setStep((s) => Math.max(0, s - 1));
  }, []);

  useLayoutEffect(() => {
    primaryRef.current?.focus();
  }, [step]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) {
        return;
      }
      const root = dialogRef.current;
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => !el.hasAttribute("disabled"),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const cur = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (cur === first || !root.contains(cur)) {
          e.preventDefault();
          last.focus();
        }
      } else if (cur === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [finish]);

  if (typeof document === "undefined") {
    return null;
  }

  const highlight =
    highlightSelector && frameRect && ringStyle ? (
      <div className="cc-map-onboarding-highlight" style={ringStyle} aria-hidden />
    ) : null;

  return createPortal(
    <div className="cc-map-onboarding-root" role="presentation">
      {highlight}
      <SpotlightMask
        rect={highlightSelector ? frameRect : null}
        vw={vw}
        vh={vh}
        holeRxPx={spotlightHoleRxPx}
      />
      <div
        ref={dialogRef}
        className={
          placement === "viewport-center"
            ? "cc-map-onboarding-card-wrap cc-map-onboarding-card-wrap--viewport-center"
            : "cc-map-onboarding-card-wrap"
        }
        style={
          placement === "viewport-center" || !cardPos ? undefined : { top: cardPos.top, left: cardPos.left }
        }
        role="dialog"
        aria-modal="true"
        aria-labelledby="cc-map-onboarding-title"
        aria-describedby="cc-map-onboarding-body"
      >
        <div className="cc-map-onboarding-card">
          <header className="cc-map-onboarding-card__head">
            <div className="cc-map-onboarding-card__titles">
              <p className="cc-map-onboarding-kicker">{meta.kicker}</p>
              <h2 className="cc-map-onboarding-title" id="cc-map-onboarding-title">
                {meta.title}
              </h2>
            </div>
            <button
              type="button"
              className="cc-map-onboarding-skip"
              onClick={finish}
              aria-label="Skip tour and dismiss"
            >
              Skip
            </button>
          </header>
          <div className="cc-map-onboarding-body" id="cc-map-onboarding-body">
            {meta.body}
          </div>

          {isLast && workspaces.length > 0 ? (
            <ul className="cc-map-onboarding-workspaces">
              {workspaces.slice(0, 6).map((w) => (
                <li key={w.id}>
                  <button type="button" onClick={() => onPickWorkspace(w.id)}>
                    Open {w.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="cc-map-onboarding-actions">
            {step === 0 && workspaces.length === 0 ? (
              <>
                <button
                  ref={primaryRef}
                  type="button"
                  className="cc-map-onboarding-primary"
                  onClick={onAddProject}
                >
                  Add workspace
                </button>
                <button type="button" className="cc-map-onboarding-secondary" onClick={goNext}>
                  Take the tour
                </button>
              </>
            ) : isLast ? (
              <>
                <button
                  ref={primaryRef}
                  type="button"
                  className="cc-map-onboarding-primary"
                  onClick={onAddProject}
                >
                  Add workspace
                </button>
                <button type="button" className="cc-map-onboarding-secondary" onClick={finish}>
                  Done
                </button>
              </>
            ) : (
              <>
                <button
                  ref={primaryRef}
                  type="button"
                  className="cc-map-onboarding-primary"
                  onClick={goNext}
                >
                  Next
                </button>
                {step > 0 ? (
                  <button
                    type="button"
                    className="cc-map-onboarding-secondary"
                    onClick={goBack}
                  >
                    Back
                  </button>
                ) : null}
              </>
            )}
          </div>
          {step === 0 && workspaces.length === 0 ? null : (
            <p className="cc-map-onboarding-progress" aria-live="polite" aria-atomic="true">
              {`${step + 1} / ${STEPS.length}`}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
