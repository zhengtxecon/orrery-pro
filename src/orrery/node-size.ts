// Core Graph's relative node-size curve in Obsidian 1.12.7. The 2D renderer
// applies its own global multiplier after this function; Orrery does the same
// with `nodeScale` after converting the result into 3D world units.
export function graphViewNodeSize(weight: number): number {
  const safeWeight = Number.isFinite(weight) ? Math.max(0, weight) : 0;
  return Math.max(8, Math.min(3 * Math.sqrt(safeWeight + 1), 30));
}
