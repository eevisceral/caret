import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import {
  MAP_FIT,
  MAP_VIEW_MAX_ZOOM,
  mapFitAllExtentRect,
  mapFitAllViewOptions,
  mapFitPaddingForWorkspaceCount,
  mapFitViewOptions,
  mapMinZoomFloorForWorkspaceCount,
  scheduleLayoutFrame,
  snapViewportTranslation,
} from "./commandMapFraming";
import { flowIslandFrameForZoneIndex, flowIslandFrameUnionRect } from "../../utils/commandMapLayout";

describe("mapFitAllExtentRect", () => {
  it("uses only island union when there are no nodes", () => {
    expect(mapFitAllExtentRect(1, [])).toEqual(flowIslandFrameUnionRect(1));
  });
  it("expands the rect when a node sits outside a tight island set", () => {
    const island0 = flowIslandFrameForZoneIndex(0);
    const far: Node = {
      id: "n1",
      type: "agentUnit",
      position: { x: island0.x + island0.width + 400, y: island0.y },
      data: {},
      measured: { width: 58, height: 24 },
    };
    const r = mapFitAllExtentRect(1, [far])!;
    expect(r.width).toBeGreaterThan(island0.width);
  });
});

describe("mapFitViewOptions", () => {
  it("adds min/max zoom to frame preset", () => {
    const o = mapFitViewOptions(MAP_FIT.frame, 0.15);
    expect(o.padding).toBe(MAP_FIT.frame.padding);
    expect(o.duration).toBe(MAP_FIT.frame.duration);
    expect(o.minZoom).toBe(0.15);
    expect(o.maxZoom).toBe(1.8);
  });
});

describe("snapViewportTranslation", () => {
  it("aligns to device pixels when dpr is 2", () => {
    const prev = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    try {
      Object.defineProperty(window, "devicePixelRatio", {
        configurable: true,
        get: () => 2,
      });
      expect(snapViewportTranslation(10.3, 20.7)).toEqual({ x: 10.5, y: 20.5 });
    } finally {
      if (prev) {
        Object.defineProperty(window, "devicePixelRatio", prev);
      } else {
        delete (window as unknown as { devicePixelRatio?: number }).devicePixelRatio;
      }
    }
  });
});

describe("MAP_FIT.workspace cycle / island", () => {
  it("tightens on the island vs generic frame and keeps Mod workspace hop snappier than Mod+F frame", () => {
    expect(MAP_FIT.workspaceIsland.padding).toBeLessThan(MAP_FIT.frame.padding);
    expect(MAP_FIT.workspaceCycle.padding).toBe(MAP_FIT.workspaceIsland.padding);
    expect(MAP_FIT.workspaceCycle.duration).toBeLessThanOrEqual(MAP_FIT.workspaceIsland.duration);
  });
});

describe("mapFitAllViewOptions", () => {
  it("uses dynamic padding with shared max zoom", () => {
    const o = mapFitAllViewOptions(0.18, 0.2, 240);
    expect(o.padding).toBe(0.18);
    expect(o.duration).toBe(240);
    expect(o.minZoom).toBe(0.2);
    expect(o.maxZoom).toBe(MAP_VIEW_MAX_ZOOM);
  });
});

describe("mapFitPaddingForWorkspaceCount", () => {
  it("uses tighter padding for one or two workspaces", () => {
    expect(mapFitPaddingForWorkspaceCount(1)).toBeLessThan(mapFitPaddingForWorkspaceCount(5));
    expect(mapFitPaddingForWorkspaceCount(2)).toBe(mapFitPaddingForWorkspaceCount(1));
  });
});

describe("mapMinZoomFloorForWorkspaceCount", () => {
  it("raises the floor when few workspaces limit useful zoom-out", () => {
    expect(mapMinZoomFloorForWorkspaceCount(1)).toBeGreaterThan(mapMinZoomFloorForWorkspaceCount(7));
    expect(mapMinZoomFloorForWorkspaceCount(2)).toBe(mapMinZoomFloorForWorkspaceCount(1));
    expect(mapMinZoomFloorForWorkspaceCount(4)).toBeGreaterThan(mapMinZoomFloorForWorkspaceCount(6));
  });
});

describe("scheduleLayoutFrame", () => {
  let prevRaf: typeof globalThis.requestAnimationFrame | undefined;

  beforeEach(() => {
    prevRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
      queueMicrotask(() => {
        cb(0);
      });
      return 0;
    };
  });
  afterEach(() => {
    if (prevRaf !== undefined) {
      globalThis.requestAnimationFrame = prevRaf;
    }
  });

  it("invokes after two animation frames", async () => {
    let calls = 0;
    const fn = () => {
      calls += 1;
    };
    scheduleLayoutFrame(fn);
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(1);
  });
});
