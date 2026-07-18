import { describe, expect, it } from "vitest";
import {
  graphGroupId,
  hash01,
  makeGraphPalette,
  rgbIntToHex,
} from "../src/orrery/colors";

describe("Graph View colors", () => {
  it("keeps renderer hashes stable without using them as colors", () => {
    expect(hash01("a.md->b.md")).toBe(hash01("a.md->b.md"));
    expect(hash01("a.md->b.md")).not.toBe(hash01("b.md->a.md"));
  });

  it("uses stable ids based on Graph color-group order", () => {
    expect(graphGroupId(0)).toBe("graph-group:0");
    expect(graphGroupId(12)).toBe("graph-group:12");
  });

  it("converts packed Graph rgb values to padded CSS hex", () => {
    expect(rgbIntToHex(0)).toBe("#000000");
    expect(rgbIntToHex(50)).toBe("#000032");
    expect(rgbIntToHex(0xff00aa)).toBe("#ff00aa");
  });

  it("uses exact group colors and the theme fallback for unmatched notes", () => {
    const palette = makeGraphPalette(
      { "graph-group:0": "#ff0000", "graph-group:3": "#00fbff" },
      "#b3b3b3"
    );
    expect(palette("graph-group:0")).toBe("#ff0000");
    expect(palette("graph-group:3")).toBe("#00fbff");
    expect(palette("graph-default")).toBe("#b3b3b3");
  });
});
