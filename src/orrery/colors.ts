// PURE color helpers shared by the Obsidian adapter and renderer.

export const DEFAULT_GRAPH_GROUP = "graph-default";

// Stable 0..1 hash used by the renderer to orient curved links. It is unrelated
// to color selection; Graph View remains the sole color source.
export function hash01(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100000) / 100000;
}

export function graphGroupId(index: number): string {
  return `graph-group:${index}`;
}

/** Convert Obsidian's packed 0xRRGGBB Graph color to a CSS hex color. */
export function rgbIntToHex(rgb: number): string {
  const normalized = Math.trunc(rgb) & 0xffffff;
  return `#${normalized.toString(16).padStart(6, "0")}`;
}

/** Build the exact Graph View palette, with the theme's graph-node fallback. */
export function makeGraphPalette(
  colorsByGroup: Record<string, string>,
  defaultColor: string
): (group: string) => string {
  return (group: string) => colorsByGroup[group] ?? defaultColor;
}
