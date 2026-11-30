import { describe, expect, it } from "vitest";
import {
  agentUnitLocalTopLeftForLandCell,
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
  flowIslandFrameForZoneIndex,
  flowIslandFrameUnionRect,
  MAP_ZONE_DECK_INSET,
  MAP_ZONE_STRIDE_X,
  MAP_ZONE_STRIDE_Y,
  mapFlowTranslateExtent,
  makeFlowNodeId,
  makeWorkspaceDeckFlowId,
  parseFlowNodeId,
  parseWorkspaceDeckFlowId,
  workspaceDeckDimensions,
  workspaceDeckPosition,
  workspaceZoneIndexForFlowPoint,
  zoneGridSlotForIndex,
  zoneOriginForIndex,
} from "./commandMapLayout";
import { PIRATE_TILE_PX } from "../components/command-center/pirates/tileSheet";

describe("workspaceZoneIndexForFlowPoint", () => {
  it("returns 0 in first cell for first workspace", () => {
    expect(workspaceZoneIndexForFlowPoint({ x: 2, y: 3 }, 1)).toBe(0);
  });
  it("returns next column for second zone when it exists", () => {
    const x = MAP_ZONE_STRIDE_X + 10;
    expect(workspaceZoneIndexForFlowPoint({ x, y: 20 }, 2)).toBe(1);
  });
  it("returns null when no workspaces", () => {
    expect(workspaceZoneIndexForFlowPoint({ x: 0, y: 0 }, 0)).toBeNull();
  });
  it("returns null for grid cell beyond current workspace count", () => {
    const x = 3 * MAP_ZONE_STRIDE_X;
    expect(workspaceZoneIndexForFlowPoint({ x, y: 0 }, 1)).toBeNull();
  });
  it("fourth workspace sits at bottom-right of the initial 2 by 2", () => {
    const x = MAP_ZONE_STRIDE_X + 5;
    const y = MAP_ZONE_STRIDE_Y + 5;
    expect(workspaceZoneIndexForFlowPoint({ x, y }, 4)).toBe(3);
  });
});

describe("zoneGridSlotForIndex", () => {
  it("places the first four workspaces in a 2x2, then adds columns to the right in pairs", () => {
    expect(zoneGridSlotForIndex(0)).toEqual({ col: 0, row: 0 });
    expect(zoneGridSlotForIndex(1)).toEqual({ col: 1, row: 0 });
    expect(zoneGridSlotForIndex(2)).toEqual({ col: 0, row: 1 });
    expect(zoneGridSlotForIndex(3)).toEqual({ col: 1, row: 1 });
    expect(zoneGridSlotForIndex(4)).toEqual({ col: 2, row: 0 });
    expect(zoneGridSlotForIndex(5)).toEqual({ col: 2, row: 1 });
    expect(zoneGridSlotForIndex(6)).toEqual({ col: 3, row: 0 });
    expect(zoneGridSlotForIndex(7)).toEqual({ col: 3, row: 1 });
  });
});

describe("agentUnitLocalTopLeftForLandCell", () => {
  it("round-trips tile indices via foot-bottom + centered-X inverse", () => {
    const tx = 4;
    const ty = 7;
    const l = agentUnitLocalTopLeftForLandCell(tx, ty);
    const tx2 = Math.floor(
      (l.x - MAP_ZONE_DECK_INSET - (PIRATE_TILE_PX - AGENT_UNIT_NODE_WIDTH) / 2) / PIRATE_TILE_PX,
    );
    const ty2 =
      Math.floor((l.y + AGENT_UNIT_NODE_HEIGHT - MAP_ZONE_DECK_INSET) / PIRATE_TILE_PX) - 1;
    expect(tx2).toBe(tx);
    expect(ty2).toBe(ty);
  });
});

describe("workspace deck ids and geometry", () => {
  it("round-trips workspace id through deck flow id", () => {
    const id = makeWorkspaceDeckFlowId("proj-a");
    expect(parseWorkspaceDeckFlowId(id)).toEqual({ workspaceId: "proj-a" });
    expect(parseWorkspaceDeckFlowId("agent::t1")).toBeNull();
  });

  it("distinguishes agent flow ids from deck zone ids", () => {
    const id = makeFlowNodeId("ws-1", "th-2");
    expect(parseFlowNodeId(id)).toEqual({ workspaceId: "ws-1", threadId: "th-2" });
    expect(parseWorkspaceDeckFlowId(id)).toBeNull();
  });

  it("keeps deck frame bounded by zone stride", () => {
    const o = zoneOriginForIndex(0);
    const pos = workspaceDeckPosition(o);
    const dim = workspaceDeckDimensions();
    expect(pos.x).toBe(o.x + MAP_ZONE_DECK_INSET);
    expect(pos.y).toBe(o.y + MAP_ZONE_DECK_INSET);
    expect(dim.width).toBeLessThanOrEqual(MAP_ZONE_STRIDE_X);
    expect(dim.height).toBeLessThanOrEqual(MAP_ZONE_STRIDE_Y);
    expect(pos.x + dim.width).toBeLessThanOrEqual(o.x + MAP_ZONE_STRIDE_X);
    expect(pos.y + dim.height).toBeLessThanOrEqual(o.y + MAP_ZONE_STRIDE_Y);
  });
});

describe("mapFlowTranslateExtent", () => {
  it("uses a modest rect when there are no workspaces", () => {
    const [[x0, y0], [x1, y1]] = mapFlowTranslateExtent(0);
    expect(x1 - x0).toBeGreaterThan(120);
    expect(y1 - y0).toBeGreaterThan(120);
    expect(x0).toBeLessThan(0);
  });
  it("grows horizontally with a second workspace on the first row", () => {
    const [[,], [oneX]] = mapFlowTranslateExtent(1);
    const [[,], [twoX]] = mapFlowTranslateExtent(2);
    expect(twoX).toBeGreaterThan(oneX);
  });
  it("grows vertically when the third workspace fills the bottom row of the 2x2", () => {
    const [[,], [, twoY]] = mapFlowTranslateExtent(2);
    const [[,], [, threeY]] = mapFlowTranslateExtent(3);
    expect(threeY).toBeGreaterThan(twoY);
  });
});

describe("flowIslandFrameUnionRect", () => {
  it("returns null for zero zones", () => {
    expect(flowIslandFrameUnionRect(0)).toBeNull();
  });
  it("matches a single zone island", () => {
    expect(flowIslandFrameUnionRect(1)).toEqual(flowIslandFrameForZoneIndex(0));
  });
  it("unions the first two columns so width spans both islands", () => {
    const u = flowIslandFrameUnionRect(2)!;
    const a = flowIslandFrameForZoneIndex(0);
    const b = flowIslandFrameForZoneIndex(1);
    expect(u.x).toBe(a.x);
    expect(u.y).toBeLessThanOrEqual(Math.min(a.y, b.y));
    expect(u.width).toBe(Math.max(a.x + a.width, b.x + b.width) - u.x);
  });
});
