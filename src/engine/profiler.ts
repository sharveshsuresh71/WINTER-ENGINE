// Performance profiling module for WINTER ENGINE.
// Provides frame-time measurement, GPU/CPU timing, and profiling markers
// that can be used by the AI assistant and editor to identify bottlenecks.
import { performance } from "node:perf_hooks";

export interface ProfileSample {
  name: string;
  start: number;
  end: number;
  duration: number;
  frame: number;
}

export interface ProfileReport {
  frameCount: number;
  totalTime: number;
  averageFrameTime: number;
  minFrameTime: number;
  maxFrameTime: number;
  samples: Record<string, { count: number; total: number; min: number; max: number; average: number }>;
}

/**
 * Profiler collects timing samples for named operations across frames.
 * Use `begin(name)` / `end(name)` to wrap a block of work, or `frame()` to
 * track frame boundaries. All times are in milliseconds.
 */
export class Profiler {
  private active = new Map<string, { start: number; frame: number }>();
  private samples: ProfileSample[] = [];
  private frameNumber = 0;
  private frameStart = 0;
  private readonly maxSamples = 5000;

  /** Mark the start of a named operation. */
  begin(name: string): void {
    this.active.set(name, { start: performance.now(), frame: this.frameNumber });
  }

  /** Mark the end of a named operation started with begin(name). */
  end(name: string): void {
    const entry = this.active.get(name);
    if (!entry) return;
    const end = performance.now();
    const sample: ProfileSample = {
      name,
      start: entry.start,
      end,
      duration: end - entry.start,
      frame: entry.frame,
    };
    this.active.delete(name);
    if (this.samples.length >= this.maxSamples) this.samples.shift();
    this.samples.push(sample);
  }

  /** Start a new frame. Call once per render frame. */
  frame(): void {
    this.frameStart = performance.now();
    this.frameNumber++;
  }

  /** Get the current frame number. */
  getFrame(): number { return this.frameNumber; }

  /** Get all samples for a named operation. */
  samplesFor(name: string): ProfileSample[] {
    return this.samples.filter((s) => s.name === name);
  }

  /** Generate a summary report of all profiled operations. */
  report(): ProfileReport {
    const byName = new Map<string, ProfileSample[]>();
    for (const s of this.samples) {
      const list = byName.get(s.name) ?? [];
      list.push(s);
      byName.set(s.name, list);
    }
    const samples: Record<string, { count: number; total: number; min: number; max: number; average: number }> = {};
    for (const [name, list] of byName) {
      const total = list.reduce((a, s) => a + s.duration, 0);
      samples[name] = {
        count: list.length,
        total,
        min: Math.min(...list.map((s) => s.duration)),
        max: Math.max(...list.map((s) => s.duration)),
        average: total / list.length,
      };
    }
    const frameTimes = this.samples.filter((s) => s.name === "frame").map((s) => s.duration);
    return {
      frameCount: this.frameNumber,
      totalTime: this.samples.reduce((a, s) => a + s.duration, 0),
      averageFrameTime: frameTimes.length > 0 ? frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length : 0,
      minFrameTime: frameTimes.length > 0 ? Math.min(...frameTimes) : 0,
      maxFrameTime: frameTimes.length > 0 ? Math.max(...frameTimes) : 0,
      samples,
    };
  }

  /** Clear all collected samples. */
  clear(): void {
    this.samples = [];
    this.active.clear();
    this.frameNumber = 0;
  }
}

/** Global profiler instance shared across the engine. */
export const profiler = new Profiler();

/** Convenience: run an async function under a profile sample. */
export async function profile<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  profiler.begin(name);
  try {
    return await fn();
  } finally {
    profiler.end(name);
  }
}
