import { useViewport } from "@xyflow/react";
import { memo, useMemo, useState } from "react";
import { hashStringToUint32 } from "../../../utils/hashStringToUint32";
import {
  zoneMapNeighborFlags,
  zoneOriginForIndex,
  workspaceDeckDimensions,
  workspaceDeckPosition,
} from "../../../utils/commandMapLayout";
import { unitSituationAria } from "../commandCenterA11y";
import type { WorkspaceMapIslandData } from "../commandCenterTypes";
import { computeIslandFlagAnchorPx, WorkspaceIslandLayer } from "./WorkspaceIslandLayer";

function workspaceAriaStats(data: WorkspaceMapIslandData): string {
  if (data.threadCount === 0) {
    return "empty island, no open agents";
  }
  const bits: string[] = [
    `${data.threadCount} agent${data.threadCount === 1 ? "" : "s"}`,
  ];
  if (data.pendingCount) {
    bits.push(
      `${data.pendingCount} approval${data.pendingCount === 1 ? "" : "s"} queued`,
    );
  }
  if (data.runningCount) {
    bits.push(`${data.runningCount} busy`);
  }
  if (data.errorCount) {
    bits.push(`${data.errorCount} error${data.errorCount === 1 ? "" : "s"}`);
  }
  return bits.join(", ");
}

export type MapIslandEntry = { zoneIndex: number; data: WorkspaceMapIslandData };

type Props = {
  islands: MapIslandEntry[];
};

/**
 * Renders all workspace **land** in flow/world coordinates — not React Flow nodes, so map sync does
 * not fight the island layer. Pan/zoom is applied by {@link PirateMapWorldShell}, not here.
 */
export const WorkspaceIslandsMapLayer = memo(function WorkspaceIslandsMapLayer(
  props: Props,
) {
  const { islands } = props;
  const [openWorkspaceId, setOpenWorkspaceId] = useState<string | null>(null);
  const { zoom } = useViewport();
  const iconLod = zoom < 0.3;
  const dim = useMemo(() => workspaceDeckDimensions(), []);
  const { width, height } = dim;

  if (islands.length === 0) {
    return null;
  }

  return (
    <div
      className="cc-map-islands-layer"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <div
        className="cc-map-islands-world"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          pointerEvents: "none",
        }}
      >
        {islands.map(({ zoneIndex, data: d }) => {
          const o = zoneOriginForIndex(zoneIndex);
          const pos = workspaceDeckPosition(o);
          const n = zoneMapNeighborFlags(zoneIndex, islands.length);
          const hasLeftNeighbor = n.hasLeft;
          const hasRightNeighbor = n.hasRight;
          const hasTopNeighbor = n.hasTop;
          const hasBottomNeighbor = n.hasBottom;
          const outerRadiusPx = 14;
          const topLeftRadius = !hasTopNeighbor && !hasLeftNeighbor ? outerRadiusPx : 0;
          const topRightRadius = !hasTopNeighbor && !hasRightNeighbor ? outerRadiusPx : 0;
          const bottomRightRadius = !hasBottomNeighbor && !hasRightNeighbor ? outerRadiusPx : 0;
          const bottomLeftRadius = !hasBottomNeighbor && !hasLeftNeighbor ? outerRadiusPx : 0;
          const situation = d.situation;
          const fogged = situation === "offline";
          const alertBlink = situation === "attention";
          const runningBreathe = situation === "busy" || d.anyProcessing;
          const rootClass = [
            "cc-zone",
            "cc-zone--pirate-island",
            "cc-zone--kenney",
            "cc-zone--map-land",
            d.isActiveWorkspace && "cc-zone--active-ws",
            `cc-zone--situation-${situation}`,
            fogged && "cc-zone--fogged",
            alertBlink && "cc-zone--alert",
            d.isKeyboardCommandTargetZone && "cc-zone--keyboard-cue",
            runningBreathe && "cc-zone--ops",
            iconLod && "cc-zone--kenney--far",
          ]
            .filter(Boolean)
            .join(" ");
          const pathHint = d.path.length > 64 ? `${d.path.slice(0, 60)}…` : d.path;
          const pathTitle = [d.path, d.branchLabel ? `branch: ${d.branchLabel}` : null]
            .filter(Boolean)
            .join(" · ");
          const flagAnchor = computeIslandFlagAnchorPx(d.islandSeed, width, height);
          const flagAnchorX = flagAnchor?.x ?? width * 0.5;
          const flagAnchorY = flagAnchor?.y ?? height * 0.45;
          const regionLabel = `Island, ${d.name} workspace. ${unitSituationAria(
            situation,
          )}, ${workspaceAriaStats(d)}`;
          return (
            <div
              key={d.workspaceId}
              className="cc-map-island-mount"
              style={{
                position: "absolute",
                left: pos.x,
                top: pos.y,
                width,
                height,
                pointerEvents: "none",
              }}
            >
              <div
                className={rootClass}
                data-testid={`cc-zone-${d.workspaceId}`}
                data-cc-keyboard-cue={d.isKeyboardCommandTargetZone ? "true" : undefined}
                role="region"
                title={pathTitle}
                aria-label={regionLabel}
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  width: "100%",
                  height: "100%",
                  borderRadius: `${topLeftRadius}px ${topRightRadius}px ${bottomRightRadius}px ${bottomLeftRadius}px`,
                  pointerEvents: "none",
                }}
              >
                <WorkspaceIslandLayer
                  islandSeed={d.islandSeed}
                  decorSeed={hashStringToUint32(`workspace-decor|${d.workspaceId}`)}
                  widthPx={width}
                  heightPx={height}
                />
                <div
                  className="cc-zone--kenney__flag-anchor"
                  style={{
                    left: `${flagAnchorX}px`,
                    top: `${flagAnchorY}px`,
                    pointerEvents: "auto",
                  }}
                >
                  <div className="cc-zone--kenney__flag-workspace" aria-hidden>
                    <span className="cc-unit--kenney__name">{d.name}</span>
                  </div>
                  <button
                    type="button"
                    className="cc-zone--kenney__flag-trigger cc-zone--kenney__flag-trigger--island"
                    aria-expanded={openWorkspaceId === d.workspaceId}
                    aria-label={`Open ${d.name} island details`}
                    data-tauri-drag-region="false"
                    style={{ pointerEvents: "auto" }}
                    onPointerDown={(event) => {
                      // Prevent React Flow pane drag from stealing the click.
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenWorkspaceId((cur) => (cur === d.workspaceId ? null : d.workspaceId));
                    }}
                  >
                    Info
                  </button>
                </div>
                {openWorkspaceId === d.workspaceId && !iconLod ? (
                  <div
                    className="cc-zone--kenney__flag-panel"
                    role="dialog"
                    aria-label={`${d.name} workspace details`}
                    style={{
                      left: `${Math.max(8, Math.min(width - 208, flagAnchorX - 96))}px`,
                      top: `${Math.max(24, flagAnchorY + 22)}px`,
                      right: "auto",
                      width: `${Math.min(200, width - 16)}px`,
                      pointerEvents: "auto",
                    }}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                    }}
                  >
                    <div className="cc-zone--kenney__flag-panel-title cc-font-display">{d.name}</div>
                    <div className="cc-zone--kenney__flag-panel-status cc-font-mono">{unitSituationAria(situation)}</div>
                    <p className="cc-zone--kenney__flag-panel-path cc-font-mono">{pathHint}</p>
                  </div>
                ) : null}
                {d.isKeyboardCommandTargetZone ? (
                  <div className="cc-zone--kenney__cue cc-font-mono" aria-hidden>
                    Review
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
