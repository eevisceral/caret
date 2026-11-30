import { memo, useMemo } from "react";
import { PIRATE_UNIT_FOOTSTEPS_GID } from "./kenneyPiratesTileCatalog";
import {
  gidToSourceRect,
  PIRATE_PACK_STRIDE_PX,
  PIRATE_SHEET_PX_H,
  PIRATE_SHEET_PX_W,
  PIRATE_TILEMAP_PACKED_URL,
  PIRATE_TILE_PX,
} from "./tileSheet";

type Props = {
  className?: string;
};

/**
 * Footsteps marker (GID 93) rendered behind the map agent figure.
 */
export const PirateFootstepsSprite = memo(function PirateFootstepsSprite(props: Props) {
  const { className } = props;
  const r = useMemo(() => gidToSourceRect(PIRATE_UNIT_FOOTSTEPS_GID), []);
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
