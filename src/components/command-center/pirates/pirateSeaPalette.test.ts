import { describe, expect, it } from "vitest";
import { PIRATE_SEA_FLOOR_RGB, PIRATE_SHADE_DARK_RGB, rgbCss, rgbaCss } from "./pirateSeaPalette";

describe("pirateSeaPalette", () => {
  it("rgbCss converts sampled Kenney triplet", () => {
    expect(rgbCss(PIRATE_SEA_FLOOR_RGB)).toBe("rgb(142, 139, 183)");
    expect(rgbCss(PIRATE_SHADE_DARK_RGB)).toBe("rgb(68, 65, 93)");
  });

  it("rgbaCss clamps alpha", () => {
    expect(rgbaCss(PIRATE_SEA_FLOOR_RGB, 0.5)).toBe("rgba(142, 139, 183, 0.5)");
    expect(rgbaCss(PIRATE_SHADE_DARK_RGB, -1)).toBe("rgba(68, 65, 93, 0)");
    expect(rgbaCss(PIRATE_SHADE_DARK_RGB, 2)).toBe("rgba(68, 65, 93, 1)");
  });
});
