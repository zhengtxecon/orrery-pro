export interface InteractionFrameTiming {
  timestamp: number;
  totalMs: number;
  physicsMs: number;
  chargeMs: number;
  linkMs: number;
  centerMs: number;
  nodeSyncMs: number;
  edgeMs: number;
}

export interface TimingPercentiles {
  p50: number;
  p95: number;
}

export interface InteractionPerformanceSnapshot {
  sampleCount: number;
  fps: number;
  total: TimingPercentiles;
  physics: TimingPercentiles;
  charge: TimingPercentiles;
  link: TimingPercentiles;
  center: TimingPercentiles;
  nodeSync: TimingPercentiles;
  edge: TimingPercentiles;
}

const MAX_CONTINUOUS_FRAME_GAP_MS = 250;

function finiteDuration(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function percentile(values: number[], quantile: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * quantile;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function summarize(values: number[]): TimingPercentiles {
  return {
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
  };
}

/** Rolling CPU timings for active drag/settle frames only. */
export class InteractionPerformanceTracker {
  private readonly samples: InteractionFrameTiming[] = [];
  private readonly frameIntervals: number[] = [];
  private lastTimestamp: number | null = null;
  private readonly maxSamples: number;

  constructor(maxSamples = 120) {
    this.maxSamples = Math.max(1, Math.floor(maxSamples));
  }

  record(sample: InteractionFrameTiming): void {
    const timestamp = Number.isFinite(sample.timestamp)
      ? sample.timestamp
      : 0;
    if (this.lastTimestamp !== null) {
      const interval = timestamp - this.lastTimestamp;
      if (interval > 0 && interval <= MAX_CONTINUOUS_FRAME_GAP_MS) {
        this.frameIntervals.push(interval);
        this.trim(this.frameIntervals);
      }
    }
    this.lastTimestamp = timestamp;

    this.samples.push({
      timestamp,
      totalMs: finiteDuration(sample.totalMs),
      physicsMs: finiteDuration(sample.physicsMs),
      chargeMs: finiteDuration(sample.chargeMs),
      linkMs: finiteDuration(sample.linkMs),
      centerMs: finiteDuration(sample.centerMs),
      nodeSyncMs: finiteDuration(sample.nodeSyncMs),
      edgeMs: finiteDuration(sample.edgeMs),
    });
    this.trim(this.samples);
  }

  snapshot(): InteractionPerformanceSnapshot {
    const intervals = summarize(this.frameIntervals);
    return {
      sampleCount: this.samples.length,
      fps: intervals.p50 > 0 ? 1000 / intervals.p50 : 0,
      total: summarize(this.samples.map((sample) => sample.totalMs)),
      physics: summarize(this.samples.map((sample) => sample.physicsMs)),
      charge: summarize(this.samples.map((sample) => sample.chargeMs)),
      link: summarize(this.samples.map((sample) => sample.linkMs)),
      center: summarize(this.samples.map((sample) => sample.centerMs)),
      nodeSync: summarize(this.samples.map((sample) => sample.nodeSyncMs)),
      edge: summarize(this.samples.map((sample) => sample.edgeMs)),
    };
  }

  private trim(values: unknown[]): void {
    const excess = values.length - this.maxSamples;
    if (excess > 0) values.splice(0, excess);
  }
}

function formatMilliseconds(value: number): string {
  return value < 10 ? value.toFixed(2) : value.toFixed(1);
}

function formatPair(value: TimingPercentiles): string {
  return `${formatMilliseconds(value.p50)} / ${formatMilliseconds(value.p95)} ms`;
}

export function formatInteractionPerformance(
  snapshot: InteractionPerformanceSnapshot
): string {
  const fps = snapshot.fps > 0 ? `${Math.round(snapshot.fps)} FPS` : "sampling";
  return [
    `Interaction ${fps}`,
    `Total     ${formatPair(snapshot.total)}`,
    `Physics   ${formatPair(snapshot.physics)}`,
    `Charge    ${formatPair(snapshot.charge)}`,
    `Links     ${formatPair(snapshot.link)}`,
    `Center    ${formatPair(snapshot.center)}`,
    `Nodes     ${formatPair(snapshot.nodeSync)}`,
    `Edges     ${formatPair(snapshot.edge)}`,
    "          p50 / p95",
  ].join("\n");
}
