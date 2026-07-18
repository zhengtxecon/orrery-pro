import { describe, expect, it } from "vitest";
import { writeEdgeGradient } from "../src/orrery/edge-gradient";

describe("edge endpoint gradients", () => {
  it("writes a continuous source-to-target gradient across LineSegments", () => {
    const colors = new Float32Array(12);

    writeEdgeGradient(
      colors,
      0,
      2,
      { r: 1, g: 0, b: 0 },
      { r: 0, g: 0, b: 1 },
      1
    );

    expect([...colors]).toEqual([
      1, 0, 0,
      0.5, 0, 0.5,
      0.5, 0, 0.5,
      0, 0, 1,
    ]);
  });

  it("keeps the blend while applying the resting or hover intensity", () => {
    const colors = new Float32Array(6).fill(-1);

    writeEdgeGradient(
      colors,
      0,
      1,
      { r: 0.25, g: 0.5, b: 1 },
      { r: 1, g: 0.5, b: 0.25 },
      0.32
    );

    [0.08, 0.16, 0.32, 0.32, 0.16, 0.08].forEach((expected, index) => {
      expect(colors[index]).toBeCloseTo(expected, 6);
    });
  });
});
