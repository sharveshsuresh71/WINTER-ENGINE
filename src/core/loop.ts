// Fixed-timestep loop. Update runs at a constant step; render runs once per frame.
// Frame time is clamped so a stalled tab cannot spiral into thousands of steps.
export interface FixedLoopOptions {
  step?: number;
  maxFrame?: number;
  update: (dt: number) => void;
  render?: (alpha: number) => void;
  now?: () => number;
}

export class FixedLoop {
  step: number;
  maxFrame: number;
  update: (dt: number) => void;
  render?: (alpha: number) => void;
  now: () => number;
  acc = 0;
  last: number | null = null;
  ticks = 0;
  raf: unknown;

  constructor({ step = 1 / 60, maxFrame = 0.25, update, render, now = () => performance.now() / 1000 }: FixedLoopOptions) {
    this.step = step;
    this.maxFrame = maxFrame;
    this.update = update;
    this.render = render;
    this.now = now;
  }

  /** Advance by wall-clock time `elapsed` (seconds). Returns number of fixed steps run. */
  frame(elapsed: number): number {
    this.acc += Math.min(Math.max(elapsed, 0), this.maxFrame);
    let n = 0;
    while (this.acc >= this.step) {
      this.update(this.step);
      this.acc -= this.step;
      this.ticks++;
      n++;
    }
    this.render?.(this.acc / this.step);
    return n;
  }

  start(): void {
    const tick = () => {
      const t = this.now();
      const elapsed = this.last === null ? 0 : t - this.last;
      this.last = t;
      this.frame(elapsed);
      this.raf = globalThis.requestAnimationFrame(tick);
    };
    this.raf = globalThis.requestAnimationFrame(tick);
  }

  stop(): void {
    (globalThis as any).cancelAnimationFrame?.(this.raf);
  }
}
