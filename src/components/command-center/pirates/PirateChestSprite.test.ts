import { describe, expect, it } from "vitest";
import type { UnitSituation } from "../commandCenterTypes";
import { chestGidForSituation, shouldPlayChestCloseSound } from "./PirateChestSprite";
import {
  TREASURE_CHEST_CLOSED_GID,
  TREASURE_CHEST_HALF_OPEN_GID,
  TREASURE_CHEST_OPEN_GID,
} from "./kenneyPiratesTileCatalog";

describe("PirateChestSprite", () => {
  it("maps hold and offline/error states to closed chest", () => {
    const closedSituations: UnitSituation[] = ["idle", "stale", "offline", "error"];
    for (const s of closedSituations) {
      expect(chestGidForSituation(s)).toBe(TREASURE_CHEST_CLOSED_GID);
    }
  });

  it("maps busy work to open chest", () => {
    expect(chestGidForSituation("busy")).toBe(TREASURE_CHEST_OPEN_GID);
  });

  it("maps attention/review/unread to half-open chest", () => {
    const partialSituations: UnitSituation[] = ["attention", "review", "unread"];
    for (const s of partialSituations) {
      expect(chestGidForSituation(s)).toBe(TREASURE_CHEST_HALF_OPEN_GID);
    }
  });

  it("plays close sound only on non-closed -> closed transition", () => {
    expect(shouldPlayChestCloseSound(null, TREASURE_CHEST_CLOSED_GID)).toBe(false);
    expect(shouldPlayChestCloseSound(TREASURE_CHEST_CLOSED_GID, TREASURE_CHEST_CLOSED_GID)).toBe(false);
    expect(shouldPlayChestCloseSound(TREASURE_CHEST_OPEN_GID, TREASURE_CHEST_CLOSED_GID)).toBe(true);
    expect(shouldPlayChestCloseSound(TREASURE_CHEST_HALF_OPEN_GID, TREASURE_CHEST_CLOSED_GID)).toBe(true);
    expect(shouldPlayChestCloseSound(TREASURE_CHEST_OPEN_GID, TREASURE_CHEST_OPEN_GID)).toBe(false);
  });
});
