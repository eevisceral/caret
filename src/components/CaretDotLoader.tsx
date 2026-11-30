import type { ReactNode } from "react";
import { DotmTriangle9 } from "@/components/ui/dotm-triangle-9";
import { cn } from "@/lib/utils";

import "@/styles/caret-dot-loader.css";

const SIZES = {
  xs: { size: 15, dotSize: 3.25 },
  sm: { size: 20, dotSize: 4.4 },
  md: { size: 26, dotSize: 5.6 },
  lg: { size: 32, dotSize: 6.8 },
} as const;

export type CaretDotLoaderSize = keyof typeof SIZES;

type TrianglePick = Pick<
  React.ComponentProps<typeof DotmTriangle9>,
  | "muted"
  | "speed"
  | "animated"
  | "hoverAnimated"
  | "dotClassName"
  | "cellPadding"
  | "opacityBase"
  | "opacityMid"
  | "opacityPeak"
  | "className"
>;

export function CaretDotLoader({
  size = "md",
  layout = "inline",
  className = "",
  label,
  labelSlot,
  /** Screen reader name; defaults to `label` or "Loading" */
  accessibleName,
  ariaLabel = "Loading",
  muted,
  speed = 1.4,
  animated = true,
  hoverAnimated = false,
  dotClassName,
  cellPadding,
  opacityBase,
  opacityMid,
  opacityPeak,
  className: matrixClassName,
}: {
  size?: CaretDotLoaderSize;
  layout?: "inline" | "block";
  className?: string;
  label?: string;
  labelSlot?: ReactNode;
  accessibleName?: string;
  ariaLabel?: string;
} & TrianglePick) {
  const dim = SIZES[size];
  const combinedAria =
    (accessibleName != null && accessibleName.length > 0
      ? accessibleName
      : null) ??
    (label != null && label.length > 0
      ? label
      : labelSlot
        ? ariaLabel
        : ariaLabel);
  const rootClass = cn(
    "caret-dot-loader",
    layout === "block" && "caret-dot-loader--block",
    size === "sm" && "caret-dot-loader--sm",
    className,
  );
  return (
    <div className={rootClass} data-caret-loader="">
      <DotmTriangle9
        className={cn("caret-dot-loader__glyph", matrixClassName)}
        size={dim.size}
        dotSize={dim.dotSize}
        color="currentColor"
        ariaLabel={combinedAria}
        speed={speed}
        muted={muted}
        animated={animated}
        hoverAnimated={hoverAnimated}
        dotClassName={dotClassName}
        cellPadding={cellPadding}
        opacityBase={opacityBase}
        opacityMid={opacityMid}
        opacityPeak={opacityPeak}
      />
      {label != null && label.length > 0 ? (
        <span className="caret-dot-loader__label">{label}</span>
      ) : null}
      {labelSlot}
    </div>
  );
}
