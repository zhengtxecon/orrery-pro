import { describe, expect, it } from "vitest";
import { graphViewNodeSize } from "../src/orrery/node-size";

describe("graphViewNodeSize", () => {
  it("keeps low-degree notes at Graph View's minimum size", () => {
    expect(graphViewNodeSize(0)).toBe(8);
    expect(graphViewNodeSize(6)).toBe(8);
  });

  it("grows by the square root of link degree", () => {
    expect(graphViewNodeSize(8)).toBe(9);
    expect(graphViewNodeSize(24)).toBe(15);
  });

  it("caps hubs and sanitizes invalid weights", () => {
    expect(graphViewNodeSize(99)).toBe(30);
    expect(graphViewNodeSize(9999)).toBe(30);
    expect(graphViewNodeSize(-10)).toBe(8);
    expect(graphViewNodeSize(Number.NaN)).toBe(8);
  });
});
