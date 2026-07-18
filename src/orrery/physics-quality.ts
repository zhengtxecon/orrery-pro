export interface VelocityNode {
  vx?: number;
  vy?: number;
  vz?: number;
}

const DEFAULT_CHARGE_THETA = 0.9;
const MEDIUM_GRAPH_CHARGE_THETA = 1.2;
const LARGE_GRAPH_CHARGE_THETA = 1.3;
const MEDIUM_GRAPH_NODE_COUNT = 1_200;
const LARGE_GRAPH_NODE_COUNT = 2_500;

/**
 * Keep the same global charge force while permitting a coarser Barnes-Hut
 * approximation for large vaults, where the exact tree walk is the hot path.
 */
export function interactionChargeTheta(nodeCount: number): number {
  const count = Number.isFinite(nodeCount)
    ? Math.max(0, Math.floor(nodeCount))
    : 0;
  if (count >= LARGE_GRAPH_NODE_COUNT) return LARGE_GRAPH_CHARGE_THETA;
  if (count >= MEDIUM_GRAPH_NODE_COUNT) return MEDIUM_GRAPH_CHARGE_THETA;
  return DEFAULT_CHARGE_THETA;
}

/** Largest per-tick velocity magnitude across the active physics nodes. */
export function maximumNodeSpeed(nodes: Iterable<VelocityNode>): number {
  let maximum = 0;
  for (const node of nodes) {
    const vx = Number.isFinite(node.vx) ? node.vx ?? 0 : 0;
    const vy = Number.isFinite(node.vy) ? node.vy ?? 0 : 0;
    const vz = Number.isFinite(node.vz) ? node.vz ?? 0 : 0;
    maximum = Math.max(maximum, Math.hypot(vx, vy, vz));
  }
  return maximum;
}
