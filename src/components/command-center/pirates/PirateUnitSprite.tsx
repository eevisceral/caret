import { memo, useMemo } from "react";
import { MAP_AGENT_SKULL_GID, PIRATE_UNIT_MAP_GID_REVIEW } from "./kenneyPiratesTileCatalog";
import { PIRATE_MAP_GID_FEMALE } from "../../../utils/pirateAgentIdentity";
import {
  gidToSourceRect,
  PIRATE_PACK_STRIDE_PX,
  PIRATE_SHEET_PX_H,
  PIRATE_SHEET_PX_W,
  PIRATE_TILEMAP_PACKED_URL,
  PIRATE_TILE_PX,
} from "./tileSheet";
import type { MapFigureMode, UnitSituation } from "../commandCenterTypes";

type Props = {
  situation: UnitSituation;
  mapFigureMode?: MapFigureMode;
  /** Idle GID (126/127/128); review and skull apply overrides. */
  pirateMapIdleGid: number;
  /** Extra class names (e.g. LOD-specific sizing on the map). */
  className?: string;
};

function spriteGidForUnit(
  pirateMapIdleGid: number,
  situation: UnitSituation,
  mapFigureMode: MapFigureMode | undefined,
): number {
  if (mapFigureMode === "skull") {
    return MAP_AGENT_SKULL_GID;
  }
  if (situation === "review") {
    return pirateMapIdleGid === PIRATE_MAP_GID_FEMALE
      ? PIRATE_MAP_GID_FEMALE
      : PIRATE_UNIT_MAP_GID_REVIEW;
  }
  return pirateMapIdleGid;
}

/**
 * Kenney figure on the map: static sprite scaled to {@link PIRATE_TILE_PX} (parent offsets to land cell).
 */
export const PirateUnitSprite = memo(function PirateUnitSprite(props: Props) {
  const { situation, mapFigureMode, pirateMapIdleGid, className } = props;
  const gid = spriteGidForUnit(pirateMapIdleGid, situation, mapFigureMode);
  const r = useMemo(() => gidToSourceRect(gid), [gid]);
  if (!r) {
    return null;
  }
  const scale = PIRATE_TILE_PX / PIRATE_PACK_STRIDE_PX;
  return (
    <span
      className={["cc-unit__pirate", className].filter(Boolean).join(" ")}
      style={{
        display: "inline-block",
        width: PIRATE_TILE_PX,
        height: PIRATE_TILE_PX,
        flexShrink: 0,
        backgroundImage: `url(${PIRATE_TILEMAP_PACKED_URL})`,
        backgroundSize: `${PIRATE_SHEET_PX_W * scale}px ${PIRATE_SHEET_PX_H * scale}px`,
        backgroundPosition: `-${r.sx * scale}px -${r.sy * scale}px`,
        backgroundRepeat: "no-repeat",
        verticalAlign: "middle",
        imageRendering: "pixelated",
      }}
      aria-hidden
    />
  );
});
