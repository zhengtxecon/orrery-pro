import { describe, expect, it } from "vitest";
import { cameraPositionForTarget } from "../src/orrery/camera-focus";

describe("cameraPositionForTarget", () => {
  it("keeps the target centered along the current view axis", () => {
    expect(
      cameraPositionForTarget(
        { x: 10, y: -5, z: 2 },
        { x: 0, y: 0, z: -1 },
        80
      )
    ).toEqual({ x: 10, y: -5, z: 82 });
  });

  it("normalizes the view direction before applying distance", () => {
    expect(
      cameraPositionForTarget(
        { x: 1, y: 2, z: 3 },
        { x: 0, y: -2, z: 0 },
        40
      )
    ).toEqual({ x: 1, y: 42, z: 3 });
  });

  it("uses a stable fallback for a zero direction", () => {
    expect(
      cameraPositionForTarget(
        { x: 1, y: 2, z: 3 },
        { x: 0, y: 0, z: 0 },
        25
      )
    ).toEqual({ x: 1, y: 2, z: 28 });
  });
});
