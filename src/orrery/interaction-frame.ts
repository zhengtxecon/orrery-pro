export interface AnimationFrameDriver {
  request(callback: (timestamp: number) => void): number;
  cancel(handle: number): void;
}

export interface InteractionFrameCoordinatorOptions {
  driver: AnimationFrameDriver;
  canRun: () => boolean;
  step: (timestamp: number) => void;
  shouldContinue: () => boolean;
  onIdle?: () => void;
}

/** Owns the orrery's single interaction RAF and coalesces repeated requests. */
export class InteractionFrameCoordinator {
  private frameHandle: number | null = null;
  private destroyed = false;

  constructor(private readonly options: InteractionFrameCoordinatorOptions) {}

  get hasPendingFrame(): boolean {
    return this.frameHandle !== null;
  }

  schedule(): void {
    if (
      this.destroyed ||
      this.frameHandle !== null ||
      !this.options.canRun()
    ) {
      return;
    }
    this.frameHandle = this.options.driver.request(this.runFrame);
  }

  cancel(): void {
    if (this.frameHandle === null) return;
    this.options.driver.cancel(this.frameHandle);
    this.frameHandle = null;
  }

  /** Commit the latest pointer sample now; the caller decides what follows. */
  flush(timestamp: number): void {
    this.cancel();
    if (this.destroyed) return;
    this.options.step(timestamp);
  }

  destroy(): void {
    this.cancel();
    this.destroyed = true;
  }

  private readonly runFrame = (timestamp: number): void => {
    this.frameHandle = null;
    if (this.destroyed || !this.options.canRun()) return;

    this.options.step(timestamp);
    if (this.options.shouldContinue()) {
      this.schedule();
    } else {
      this.options.onIdle?.();
    }
  };
}
