import { describe, expect, it } from "vitest";
import { DEFAULT_GRAPH_GROUP } from "../src/orrery/colors";
import {
  buildGraph,
  graphDataSignature,
  type ResolvedLinks,
} from "../src/orrery/graph";

describe("buildGraph", () => {
  const paths = ["A/one.md", "A/two.md", "B/three.md", "img.png"];
  const resolved: ResolvedLinks = {
    "A/one.md": {
      "A/two.md": 1,
      "B/three.md": 1,
      "A/one.md": 1,
      "missing.md": 1,
    },
    "A/two.md": { "A/one.md": 1 },
  };

  it("drops non-md, self-links, and missing targets; counts degree both ends", () => {
    const graph = buildGraph(paths, resolved);
    expect(graph.nodes.map((node) => node.id).sort()).toEqual([
      "A/one.md",
      "A/two.md",
      "B/three.md",
    ]);
    expect(graph.links).toHaveLength(3);

    const one = graph.nodes.find((node) => node.id === "A/one.md")!;
    expect(one.deg).toBe(3);
    expect(one.group).toBe(DEFAULT_GRAPH_GROUP);
    expect(one.label).toBe("one");
  });

  it("uses host-supplied Graph View group ids without inspecting folders", () => {
    const graph = buildGraph(paths, resolved, {
      groupsByPath: {
        "A/one.md": "graph-group:2",
        "B/three.md": "graph-group:0",
      },
    });

    expect(graph.nodes.find((node) => node.id === "A/one.md")!.group).toBe(
      "graph-group:2"
    );
    expect(graph.nodes.find((node) => node.id === "A/two.md")!.group).toBe(
      DEFAULT_GRAPH_GROUP
    );
    expect(graph.nodes.find((node) => node.id === "B/three.md")!.group).toBe(
      "graph-group:0"
    );
  });

  it("keeps every markdown file regardless of its folder", () => {
    const graph = buildGraph(
      ["Archive/a.md", "Projects/b.md", "root.md"],
      { "Archive/a.md": { "Projects/b.md": 1 } },
      { groupsByPath: { "Archive/a.md": "graph-group:1" } }
    );
    expect(graph.nodes.map((node) => node.id).sort()).toEqual([
      "Archive/a.md",
      "Projects/b.md",
      "root.md",
    ]);
  });

  it("collapses repeated references between a pair into one link", () => {
    const graph = buildGraph(
      ["X/a.md", "X/b.md"],
      { "X/a.md": { "X/b.md": 7 } }
    );
    expect(graph.links).toHaveLength(1);
    expect(graph.nodes.find((node) => node.id === "X/a.md")!.deg).toBe(1);
    expect(graph.nodes.find((node) => node.id === "X/b.md")!.deg).toBe(1);
  });

  it("returns an empty graph for empty inputs", () => {
    expect(buildGraph([], {})).toEqual({ nodes: [], links: [] });
  });

  it("detects rewired links even when the link count stays unchanged", () => {
    const first = buildGraph(
      ["X/a.md", "X/b.md", "X/c.md"],
      { "X/a.md": { "X/b.md": 1 } }
    );
    const rewired = buildGraph(
      ["X/a.md", "X/b.md", "X/c.md"],
      { "X/a.md": { "X/c.md": 1 } }
    );

    expect(first.links).toHaveLength(rewired.links.length);
    expect(graphDataSignature(first)).not.toBe(graphDataSignature(rewired));
  });
});
