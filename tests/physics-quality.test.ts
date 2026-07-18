import { describe, expect, it } from "vitest";
import {
  interactionChargeTheta,
  maximumNodeSpeed,
} from "../src/orrery/physics-quality";

describe("interaction physics quality", () => {
  it("uses a more efficient Barnes-Hut approximation only for larger graphs", () => {
    expect(interactionChargeTheta(0)).toBe(0.9);
    expect(interactionChargeTheta(1_199)).toBe(0.9);
    expect(interactionChargeTheta(1_200)).toBe(1.2);
    expect(interactionChargeTheta(2_500)).toBe(1.3);
    expect(interactionChargeTheta(Number.NaN)).toBe(0.9);
  });

  it("finds the largest finite 3D node speed", () => {
    expect(
      maximumNodeSpeed([
        { vx: 3, vy: 4, vz: 0 },
        { vx: 1, vy: 2, vz: 2 },
        { vx: Number.NaN, vy: Infinity, vz: undefined },
      ])
    ).toBe(5);
  });
});
