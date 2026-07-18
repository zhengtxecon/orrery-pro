// Obsidian adapter: load markdown content, evaluate Core Graph color groups,
// then hand the resulting group ids to the pure graph builder.
import type { App } from "obsidian";
import { makeGraphPalette } from "../orrery/colors";
import {
  buildGraph,
  graphDataSignature,
  type ResolvedLinks,
} from "../orrery/graph";
import type { OrreryData } from "../orrery/types";
import {
  graphNodeThemeColor,
  resolveGraphColorAssignments,
} from "./graph-colors";

export interface VaultGraphSnapshot {
  data: OrreryData;
  colorForGroup: (group: string) => string;
  graphGroupSignature: string;
  nodeGroupSignature: string;
  dataSignature: string;
}

export async function buildVaultGraph(app: App): Promise<VaultGraphSnapshot> {
  const files = app.vault.getMarkdownFiles();
  const colors = await resolveGraphColorAssignments(app, files);
  const resolved = (app.metadataCache.resolvedLinks ?? {}) as ResolvedLinks;
  const data = buildGraph(
    files.map((file) => file.path),
    resolved,
    { groupsByPath: colors.groupsByPath }
  );

  return {
    data,
    colorForGroup: makeGraphPalette(
      colors.colorsByGroup,
      graphNodeThemeColor()
    ),
    graphGroupSignature: colors.graphGroupSignature,
    nodeGroupSignature: colors.nodeGroupSignature,
    dataSignature: graphDataSignature(data),
  };
}
