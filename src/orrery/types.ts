// Host-agnostic data + option contract for the orrery renderer. No Obsidian and
// no three imports here, so Vantage (or any other host) can depend on this file
// without pulling in either.

export interface OrreryNode {
  id: string; // stable unique id (a vault path, in the Obsidian host)
  label: string; // display name
  group: string; // stable Graph View color-group id, or the default group
  deg: number; // link degree, drives Graph View-compatible automatic size
}

export interface OrreryLink {
  source: string; // node id
  target: string; // node id
}

export interface OrreryData {
  nodes: OrreryNode[];
  links: OrreryLink[];
}

export interface OrreryOptions {
  /** Host supplies the palette: group name -> css color. */
  colorForGroup: (group: string) => string;
  /** Auto-rotate speed; 0 disables rotation. */
  rotateSpeed: number;
  /** Drag-force response multiplier. 0 freezes other nodes; 1 is normal; 2 is strongest. */
  gravityStrength: number;
  /** UnrealBloomPass strength. */
  bloomStrength: number;
  /** Overall multiplier applied after automatic link-based node sizing. */
  nodeScale: number;
  /** Initial camera zoom. Below 1 pulls back to fit more; above 1 moves closer. */
  initialZoom: number;
  /** CSS color behind the graph. */
  background: string;
  showNebula: boolean;
  showStarfield: boolean;
  showHaze: boolean;
  /** Reheat the 3D force layout while a grabbed node pulls the surrounding graph. */
  enableDrag: boolean;
  /** Show each note's title as a label on its node (default off; busier and heavier on large vaults). */
  showLabels: boolean;
  /** Show rolling interaction CPU timings and FPS (default off). */
  showPerformanceStats: boolean;
  /** Optional host callback when a node is clicked. */
  onNodeClick?: (node: OrreryNode) => void;
  /** Persist a gravity-strength change after the canvas slider is released. */
  onGravityStrengthCommit?: (strength: number) => void | Promise<void>;
}

export interface OrreryHandle {
  resize(width: number, height: number): void;
  /** Move the camera to a note. Returns false when the node id is unknown. */
  focusNode(id: string): boolean;
  destroy(): void;
}
