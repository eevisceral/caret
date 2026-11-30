import { memo } from "react";

/**
 * Inline tactical glyphs for the command map — stroke/fill use `currentColor`
 * so existing `.cc-unit--situation-*` / `.cc-zone--situation-*` rules can tint via `color`.
 */

export type CommandMapGlyphDensity = "icon" | "compact" | "standard";

type SvgBase = {
  className?: string;
  title?: string;
};

function dimForUnit(density: CommandMapGlyphDensity): number {
  switch (density) {
    case "icon":
      return 16;
    case "compact":
      return 9;
    default:
      return 11;
  }
}

/**
 * Map agent plumb — unit reticle over the minifig; matches {@link CommandMapUnitGlyph}
 * weights (tinted via `currentColor` like other map glyphs, not a separate loud style).
 */
export const MapAgentPlumbobGlyph = memo(function MapAgentPlumbobGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} width={14} height={14} viewBox="0 0 16 16" aria-hidden>
      <path
        d="M8 1.5 14.5 8 8 14.5 1.5 8z"
        fill="currentColor"
        opacity={0.28}
      />
      <path
        d="M8 1.5 14.5 8 8 14.5 1.5 8z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      <circle cx={8} cy={8} r={2.2} fill="currentColor" />
    </svg>
  );
});

/** Agent unit — diamond reticle + core (ops-deck mark). */
export const CommandMapUnitGlyph = memo(function CommandMapUnitGlyph({
  className,
  title,
  density = "standard",
}: SvgBase & { density?: CommandMapGlyphDensity }) {
  const d = dimForUnit(density);
  return (
    <svg
      className={className}
      width={d}
      height={d}
      viewBox="0 0 16 16"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title ? <title>{title}</title> : null}
      <path
        d="M8 1.5 14.5 8 8 14.5 1.5 8z"
        fill="currentColor"
        opacity={0.22}
      />
      <path
        d="M8 1.5 14.5 8 8 14.5 1.5 8z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinejoin="round"
      />
      <circle cx={8} cy={8} r={2.25} fill="currentColor" />
    </svg>
  );
});

function dimForZone(density: CommandMapGlyphDensity): number {
  switch (density) {
    case "icon":
      return 18;
    case "compact":
      return 9;
    default:
      return 11;
  }
}

/** Workspace deck — inward corner brackets (zone frame). */
export const CommandMapZoneGlyph = memo(function CommandMapZoneGlyph({
  className,
  title,
  density = "standard",
}: SvgBase & { density?: CommandMapGlyphDensity }) {
  const d = dimForZone(density);
  return (
    <svg
      className={className}
      width={d}
      height={d}
      viewBox="0 0 16 16"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title ? <title>{title}</title> : null}
      <path
        d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="square"
        strokeLinejoin="round"
      />
      <circle cx={8} cy={8} r={1.35} fill="currentColor" opacity={0.55} />
    </svg>
  );
});

type WaypointProps = SvgBase & {
  /** Pin body fill — typically waypoint `data.color`. */
  accent: string;
};

/** Waypoint bookmark — drop pin; body uses accent, stroke uses `currentColor`. */
export const CommandMapWaypointGlyph = memo(function CommandMapWaypointGlyph({
  className,
  title,
  accent,
}: WaypointProps) {
  return (
    <svg
      className={className}
      width={14}
      height={17}
      viewBox="0 0 14 17"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title ? <title>{title}</title> : null}
      <path
        d="M7 0.75a4.35 4.35 0 0 0-4.35 4.35c0 3.1 4.35 7.65 4.35 7.65s4.35-4.55 4.35-7.65A4.35 4.35 0 0 0 7 .75z"
        fill={accent}
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <circle cx={7} cy={5.1} r={1.35} fill="currentColor" opacity={0.9} />
    </svg>
  );
});
