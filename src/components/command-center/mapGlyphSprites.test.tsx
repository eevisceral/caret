import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CommandMapUnitGlyph,
  MapAgentPlumbobGlyph,
  CommandMapWaypointGlyph,
  CommandMapZoneGlyph,
} from "./mapGlyphSprites";

describe("mapGlyphSprites", () => {
  it("renders unit glyph with viewBox and LOD sizing", () => {
    const icon = renderToStaticMarkup(<CommandMapUnitGlyph density="icon" title="T1" />);
    expect(icon).toContain('viewBox="0 0 16 16"');
    expect(icon).toContain('width="16"');
    expect(icon).toContain("height=\"16\"");
    expect(icon).toContain("<title>T1</title>");

    const compact = renderToStaticMarkup(<CommandMapUnitGlyph density="compact" />);
    expect(compact).toContain('width="9"');
    expect(compact).toContain('height="9"');
  });

  it("renders map plumb (14px) with subtle fill", () => {
    const html = renderToStaticMarkup(<MapAgentPlumbobGlyph className="cc-unit--kenney__plumbob" />);
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('width="14"');
    expect(html).toContain('opacity="0.28"');
  });

  it("renders zone glyph", () => {
    const html = renderToStaticMarkup(<CommandMapZoneGlyph density="icon" />);
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('width="18"');
  });

  it("renders waypoint pin with accent fill", () => {
    const html = renderToStaticMarkup(
      <CommandMapWaypointGlyph accent="#c0ff33" title="Pin A" />,
    );
    expect(html).toContain('fill="#c0ff33"');
    expect(html).toContain("<title>Pin A</title>");
    expect(html).toContain('viewBox="0 0 14 17"');
  });
});
