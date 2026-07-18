import type { App, TFile } from "obsidian";
import { graphGroupId, rgbIntToHex } from "../orrery/colors";

interface GraphColorRule {
  id: string;
  query: string;
  color: string;
}

interface InternalSearchQuery {
  match(file: TFile, content: string): unknown;
}

type SearchQueryConstructor = new (
  app: App,
  query: string,
  caseSensitive: boolean
) => InternalSearchQuery;

interface InternalPluginRegistry {
  getPluginById(id: string): { instance?: { options?: unknown } } | null;
}

export interface GraphColorAssignments {
  groupsByPath: Record<string, string>;
  colorsByGroup: Record<string, string>;
  graphGroupSignature: string;
  nodeGroupSignature: string;
}

export class GraphColorSyncError extends Error {
  cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "GraphColorSyncError";
    this.cause = cause;
  }
}

const constructorCache = new WeakMap<object, SearchQueryConstructor>();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function graphOptions(app: App): Record<string, unknown> {
  const registry = (app as unknown as { internalPlugins?: InternalPluginRegistry })
    .internalPlugins;
  const options = registry?.getPluginById("graph")?.instance?.options;
  const record = asRecord(options);
  if (!record) {
    throw new GraphColorSyncError(
      "Global Graph View settings are unavailable. Make sure the Graph View core plugin is enabled."
    );
  }
  return record;
}

function readRules(app: App): {
  rules: GraphColorRule[];
  signature: string;
} {
  const rawGroups = graphOptions(app).colorGroups;
  if (!Array.isArray(rawGroups)) {
    throw new GraphColorSyncError("Global Graph View color groups are unavailable.");
  }

  const rules: GraphColorRule[] = [];
  const signatureParts: Array<{
    index: number;
    query: string | null;
    rgb: number | null;
  }> = [];

  rawGroups.forEach((raw, index) => {
    const entry = asRecord(raw);
    const query = typeof entry?.query === "string" ? entry.query : null;
    const color = asRecord(entry?.color);
    const rgb = typeof color?.rgb === "number" ? color.rgb : null;
    signatureParts.push({ index, query, rgb });

    // Core Graph ignores an unfinished color-group row until it has both a
    // query and a color. Keep its original array index so priority and ids stay
    // stable even when such a row sits between valid rules.
    if (!query?.trim() || rgb === null || !Number.isFinite(rgb)) return;
    rules.push({
      id: graphGroupId(index),
      query,
      color: rgbIntToHex(rgb),
    });
  });

  return { rules, signature: JSON.stringify(signatureParts) };
}

function searchQueryConstructor(app: App): SearchQueryConstructor {
  const cached = constructorCache.get(app);
  if (cached) return cached;

  for (const leaf of app.workspace.getLeavesOfType("search")) {
    const searchQuery = (leaf.view as unknown as { searchQuery?: unknown })
      .searchQuery;
    const constructor = asRecord(searchQuery)?.constructor;
    if (
      typeof constructor === "function" &&
      typeof (constructor as { prototype?: { match?: unknown } }).prototype?.match ===
        "function"
    ) {
      const typed = constructor as SearchQueryConstructor;
      constructorCache.set(app, typed);
      return typed;
    }
  }

  throw new GraphColorSyncError(
    "Obsidian's Graph query engine is not initialized. Open the core Search pane, run any search once, then refresh Orrery Tags."
  );
}

/** Lightweight signature used when the Orrery view regains focus. */
export function globalGraphColorGroupSignature(app: App): string {
  return readRules(app).signature;
}

/**
 * Assign every note using the same private SearchQuery class as Core Graph.
 * Rules are evaluated top-to-bottom and the first match wins, exactly matching
 * Graph View's color-group priority behavior.
 */
export async function resolveGraphColorAssignments(
  app: App,
  files: TFile[]
): Promise<GraphColorAssignments> {
  const { rules, signature } = readRules(app);
  const colorsByGroup = Object.fromEntries(
    rules.map((rule) => [rule.id, rule.color])
  );
  const groupsByPath: Record<string, string> = {};

  if (rules.length) {
    const SearchQuery = searchQueryConstructor(app);
    const compiled = rules.map((rule) => {
      try {
        return {
          ...rule,
          matcher: new SearchQuery(app, rule.query, false),
        };
      } catch (error) {
        throw new GraphColorSyncError(
          `Could not compile Graph View color query: ${rule.query}`,
          error
        );
      }
    });

    const contents = await Promise.all(
      files.map(async (file) => {
        try {
          return await app.vault.cachedRead(file);
        } catch (error) {
          throw new GraphColorSyncError(
            `Could not read ${file.path} while evaluating Graph View colors.`,
            error
          );
        }
      })
    );

    files.forEach((file, index) => {
      for (const rule of compiled) {
        let result: unknown;
        try {
          result = rule.matcher.match(file, contents[index]);
        } catch (error) {
          throw new GraphColorSyncError(
            `Graph View color query failed for ${file.path}: ${rule.query}`,
            error
          );
        }
        // SearchQuery uses null for "no match". Other falsy values can still
        // represent a successful filename/metadata match, so do not coerce.
        if (result !== null) {
          groupsByPath[file.path] = rule.id;
          break;
        }
      }
    });
  }

  const nodeGroupSignature = files
    .map((file) => `${file.path}\u0000${groupsByPath[file.path] ?? ""}`)
    .join("\u0001");

  return {
    groupsByPath,
    colorsByGroup,
    graphGroupSignature: signature,
    nodeGroupSignature,
  };
}

export function graphNodeThemeColor(): string {
  const value = getComputedStyle(document.body)
    .getPropertyValue("--graph-node")
    .trim();
  return value || "#b3b3b3";
}
