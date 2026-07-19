export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Place a camera `distance` units behind a target along its current view axis.
 * `viewDirection` points from the camera toward the scene, matching Three.js.
 */
export function cameraPositionForTarget(
  target: Point3,
  viewDirection: Point3,
  distance: number
): Point3 {
  const length = Math.hypot(
    viewDirection.x,
    viewDirection.y,
    viewDirection.z
  );
  const safeDistance =
    Number.isFinite(distance) && distance > 0 ? distance : 1;

  if (!Number.isFinite(length) || length < 1e-9) {
    return { x: target.x, y: target.y, z: target.z + safeDistance };
  }

  const scale = -safeDistance / length;
  return {
    x: target.x + viewDirection.x * scale,
    y: target.y + viewDirection.y * scale,
    z: target.z + viewDirection.z * scale,
  };
}
