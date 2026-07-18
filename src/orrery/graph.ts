// PURE graph model. No Obsidian imports: turns markdown paths plus the
// resolved-links index into renderer-ready nodes and links. Color membership
// is supplied by the host because Obsidian's Graph View owns that logic.

import { DEFAULT_GRAPH_GROUP } from "./colors";
import type { OrreryData, OrreryNode } from "./types";

// Obsidian's resolvedLinks shape: { [sourcePath]: { [destPath]: count } }.
export type ResolvedLinks = Record<string, Record<string, number>>;

export interface BuildOptions {
  /** Graph View color-group id assigned to each markdown path. */
  groupsByPath?: Record<string, string>;
}

// Stable topology + degree signature. The Obsidian view uses this to rebuild
// when links are rewired without changing the total link count; that matters
// for both edge geometry and automatic node sizes.
export function graphDataSignature(data: OrreryData): string {
  const nodes = data.nodes
    .map((node) => `${node.id}\u0000${node.deg}`)
    .sort()
    .join("\u0001");
  const links = data.links
    .map((link) => `${link.source}\u0000${link.target}`)
    .sort()
    .join("\u0001");
  return `${nodes}\u0002${links}`;
}

function basename(path: string): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  return file.endsWith(".md") ? file.slice(0, -3) : file;
}

// Build nodes + links from markdown paths and the resolved-links index. Drops
// non-markdown, missing targets, and self-links; degree counts both ends.
export function buildGraph(
  paths: string[],
  resolved: ResolvedLinks,
  opts: BuildOptions = {}
): OrreryData {
  const groupsByPath = opts.groupsByPath ?? {};
  const present = new Set(paths.filter((path) => path.endsWith(".md")));

  const deg = new Map<string, number>();
  const links: OrreryData["links"] = [];
  for (const src of Object.keys(resolved)) {
    if (!present.has(src)) continue;
    for (const dest of Object.keys(resolved[src])) {
      if (!present.has(dest) || dest === src) continue;
      links.push({ source: src, target: dest });
      deg.set(src, (deg.get(src) ?? 0) + 1);
      deg.set(dest, (deg.get(dest) ?? 0) + 1);
    }
  }

  const nodes: OrreryNode[] = [];
  for (const path of present) {
    nodes.push({
      id: path,
      label: basename(path),
      group: groupsByPath[path] ?? DEFAULT_GRAPH_GROUP,
      deg: deg.get(path) ?? 0,
    });
  }

  return { nodes, links };
}
