declare module "d3-force-3d" {
  export interface SimulationNodeDatum {
    index?: number;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number | null;
    fy?: number | null;
    fz?: number | null;
  }

  export interface Simulation<NodeDatum extends SimulationNodeDatum> {
    tick(iterations?: number): this;
    stop(): this;
    alpha(): number;
    alpha(value: number): this;
    alphaMin(): number;
    alphaMin(value: number): this;
    alphaDecay(value: number): this;
    alphaTarget(): number;
    alphaTarget(value: number): this;
    velocityDecay(value: number): this;
    force(name: string, force: unknown | null): this;
  }

  export interface LinkForce<
    NodeDatum extends SimulationNodeDatum,
    LinkDatum
  > {
    id(accessor: (node: NodeDatum) => string): this;
    distance(value: number): this;
    strength(value: number | ((link: LinkDatum) => number)): this;
  }

  export interface ManyBodyForce {
    strength(value: number): this;
    distanceMax(value: number): this;
    theta(value: number): this;
  }

  export interface CenterForce {
    strength(value: number): this;
  }

  export function forceSimulation<NodeDatum extends SimulationNodeDatum>(
    nodes?: NodeDatum[],
    numDimensions?: 1 | 2 | 3
  ): Simulation<NodeDatum>;

  export function forceLink<
    NodeDatum extends SimulationNodeDatum,
    LinkDatum
  >(links?: LinkDatum[]): LinkForce<NodeDatum, LinkDatum>;

  export function forceManyBody(): ManyBodyForce;
  export function forceCenter(x?: number, y?: number, z?: number): CenterForce;
}
