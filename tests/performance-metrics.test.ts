import { describe, expect, it } from "vitest";
import {
  formatInteractionPerformance,
  InteractionPerformanceTracker,
} from "../src/orrery/performance-metrics";

describe("InteractionPerformanceTracker", () => {
  it("reports rolling p50/p95 CPU timings and interaction FPS", () => {
    const tracker = new InteractionPerformanceTracker();
    for (let index = 0; index < 4; index++) {
      tracker.record({
        timestamp: index * 16,
        totalMs: index + 1,
        physicsMs: index + 0.5,
        chargeMs: index * 0.25,
        linkMs: index * 0.2,
        centerMs: index * 0.05,
        nodeSyncMs: index * 0.1,
        edgeMs: index * 0.5,
      });
    }

    const snapshot = tracker.snapshot();
    expect(snapshot.sampleCount).toBe(4);
    expect(snapshot.fps).toBeCloseTo(62.5);
    expect(snapshot.total.p50).toBeCloseTo(2.5);
    expect(snapshot.total.p95).toBeCloseTo(3.85);
    expect(snapshot.physics.p50).toBeCloseTo(2);
    expect(snapshot.charge.p50).toBeCloseTo(0.375);
  });

  it("keeps the configured rolling window and ignores idle gaps for FPS", () => {
    const tracker = new InteractionPerformanceTracker(3);
    for (const [timestamp, totalMs] of [
      [0, 1],
      [16, 2],
      [1000, 3],
      [1016, 4],
    ] as const) {
      tracker.record({
        timestamp,
        totalMs,
        physicsMs: 0,
        chargeMs: 0,
        linkMs: 0,
        centerMs: 0,
        nodeSyncMs: 0,
        edgeMs: 0,
      });
    }

    const snapshot = tracker.snapshot();
    expect(snapshot.sampleCount).toBe(3);
    expect(snapshot.total.p50).toBe(3);
    expect(snapshot.fps).toBeCloseTo(62.5);
  });

  it("formats a compact p50/p95 panel without claiming GPU timing", () => {
    const tracker = new InteractionPerformanceTracker();
    tracker.record({
      timestamp: 0,
      totalMs: 4,
      physicsMs: 2,
      chargeMs: 1,
      linkMs: 0.8,
      centerMs: 0.2,
      nodeSyncMs: 0.5,
      edgeMs: 1.5,
    });

    const text = formatInteractionPerformance(tracker.snapshot());
    expect(text).toContain("p50 / p95");
    expect(text).toContain("Physics");
    expect(text).toContain("Charge");
    expect(text).toContain("Links");
    expect(text).toContain("Center");
    expect(text).toContain("Edges");
    expect(text).not.toContain("GPU");
  });
});
