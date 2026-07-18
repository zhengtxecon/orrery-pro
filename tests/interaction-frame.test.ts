import { describe, expect, it } from "vitest";
import {
  InteractionFrameCoordinator,
  type AnimationFrameDriver,
} from "../src/orrery/interaction-frame";

class FakeAnimationFrameDriver implements AnimationFrameDriver {
  private nextHandle = 1;
  private callbacks = new Map<number, (timestamp: number) => void>();

  get pendingCount(): number {
    return this.callbacks.size;
  }

  request(callback: (timestamp: number) => void): number {
    const handle = this.nextHandle++;
    this.callbacks.set(handle, callback);
    return handle;
  }

  cancel(handle: number): void {
    this.callbacks.delete(handle);
  }

  runNext(timestamp: number): void {
    const entry = this.callbacks.entries().next().value as
      | [number, (timestamp: number) => void]
      | undefined;
    if (!entry) throw new Error("No animation frame is pending");
    this.callbacks.delete(entry[0]);
    entry[1](timestamp);
  }
}

describe("InteractionFrameCoordinator", () => {
  it("coalesces repeated requests into one frame and one step", () => {
    const driver = new FakeAnimationFrameDriver();
    const steps: number[] = [];
    let idleCount = 0;
    const coordinator = new InteractionFrameCoordinator({
      driver,
      canRun: () => true,
      step: (timestamp) => steps.push(timestamp),
      shouldContinue: () => false,
      onIdle: () => idleCount++,
    });

    coordinator.schedule();
    coordinator.schedule();
    coordinator.schedule();

    expect(driver.pendingCount).toBe(1);
    driver.runNext(16);
    expect(steps).toEqual([16]);
    expect(driver.pendingCount).toBe(0);
    expect(idleCount).toBe(1);
  });

  it("keeps exactly one frame pending while interaction remains active", () => {
    const driver = new FakeAnimationFrameDriver();
    let shouldContinue = true;
    let stepCount = 0;
    const coordinator = new InteractionFrameCoordinator({
      driver,
      canRun: () => true,
      step: () => stepCount++,
      shouldContinue: () => shouldContinue,
    });

    coordinator.schedule();
    driver.runNext(16);
    expect(stepCount).toBe(1);
    expect(driver.pendingCount).toBe(1);

    shouldContinue = false;
    driver.runNext(32);
    expect(stepCount).toBe(2);
    expect(driver.pendingCount).toBe(0);
  });

  it("flushes the latest pointer state once and cancels the stale frame", () => {
    const driver = new FakeAnimationFrameDriver();
    const steps: number[] = [];
    const coordinator = new InteractionFrameCoordinator({
      driver,
      canRun: () => true,
      step: (timestamp) => steps.push(timestamp),
      shouldContinue: () => false,
    });

    coordinator.schedule();
    coordinator.flush(27);

    expect(steps).toEqual([27]);
    expect(driver.pendingCount).toBe(0);
    expect(coordinator.hasPendingFrame).toBe(false);
  });

  it("cancels pending work permanently when destroyed", () => {
    const driver = new FakeAnimationFrameDriver();
    let stepCount = 0;
    const coordinator = new InteractionFrameCoordinator({
      driver,
      canRun: () => true,
      step: () => stepCount++,
      shouldContinue: () => true,
    });

    coordinator.schedule();
    coordinator.destroy();
    coordinator.schedule();
    coordinator.flush(10);

    expect(driver.pendingCount).toBe(0);
    expect(stepCount).toBe(0);
  });
});
