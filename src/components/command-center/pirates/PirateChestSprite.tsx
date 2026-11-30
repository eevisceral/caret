import { memo, useEffect, useMemo, useRef } from "react";
import {
  TREASURE_CHEST_CLOSED_GID,
  TREASURE_CHEST_HALF_OPEN_GID,
  TREASURE_CHEST_OPEN_GID,
} from "./kenneyPiratesTileCatalog";
import {
  gidToSourceRect,
  PIRATE_PACK_STRIDE_PX,
  PIRATE_SHEET_PX_H,
  PIRATE_SHEET_PX_W,
  PIRATE_TILEMAP_PACKED_URL,
  PIRATE_TILE_PX,
} from "./tileSheet";
import type { UnitSituation } from "../commandCenterTypes";

type Props = {
  situation: UnitSituation;
  className?: string;
};

const viteBase =
  typeof import.meta !== "undefined" && import.meta.env?.BASE_URL != null
    ? String(import.meta.env.BASE_URL)
    : "/";
const baseWithSlash = viteBase.match(/\/$/) ? viteBase : `${viteBase}/`;
const BOOK_CLOSE_SOUND_URL = `${baseWithSlash}sounds/book-close.mp3`.replace(
  /([^:]\/)\/+/g,
  "$1"
);

/**
 * Chest state mirrors thread state on the map:
 * - Ready / quiet (`idle`) -> closed chest.
 * - Busy (`busy`: streaming and/or in-flight tools) -> open chest.
 * - transitional attention/review states -> half-open chest.
 */
export function chestGidForSituation(situation: UnitSituation): number {
  switch (situation) {
    case "busy":
      return TREASURE_CHEST_OPEN_GID;
    case "attention":
    case "review":
    case "unread":
      return TREASURE_CHEST_HALF_OPEN_GID;
    case "offline":
    case "error":
    case "stale":
    case "idle":
      return TREASURE_CHEST_CLOSED_GID;
  }
}

export function shouldPlayChestCloseSound(previousGid: number | null, nextGid: number): boolean {
  if (previousGid == null) {
    return false;
  }
  return previousGid !== TREASURE_CHEST_CLOSED_GID && nextGid === TREASURE_CHEST_CLOSED_GID;
}

export const PirateChestSprite = memo(function PirateChestSprite(props: Props) {
  const { situation, className } = props;
  const gid = chestGidForSituation(situation);
  const previousGidRef = useRef<number | null>(null);
  useEffect(() => {
    if (shouldPlayChestCloseSound(previousGidRef.current, gid)) {
      const audio = new Audio(BOOK_CLOSE_SOUND_URL);
      audio.volume = 0.2;
      void audio.play().catch(() => {
        // Browsers may block autoplay; ignore and keep map state deterministic.
      });
    }
    previousGidRef.current = gid;
  }, [gid]);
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
