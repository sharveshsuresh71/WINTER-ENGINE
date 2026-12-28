// Performance profiling module for WINTER ENGINE.
// Provides frame-time measurement, GPU/CPU timing, and profiling markers
// that can be used by the AI assistant and editor to identify bottlenecks.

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

/** Memory use now, in bytes. Uses Node's process.memoryUsage() or the browser's performance.memory. Null when neither exists. */
export function memoryUsage(): { heapUsed: number; heapTotal: number } | null {
  const proc = (globalThis as any).process;
  if (proc && typeof proc.memoryUsage === "function") {
    const m = proc.memoryUsage();
    return { heapUsed: m.heapUsed, heapTotal: m.heapTotal };
  }
  const pm = (globalThis as any).performance?.memory;
  if (pm && typeof pm.usedJSHeapSize === "number") {
    return { heapUsed: pm.usedJSHeapSize, heapTotal: pm.totalJSHeapSize };
  }
  return null;
}

/** Frame samples slower than thresholdMs, newest last. Use to find hitches. */
export function slowFrames(profiler: Profiler, thresholdMs: number): ProfileSample[] {
  return profiler.samplesFor("frame").filter((s) => s.duration > thresholdMs);
}

/** A plain-text overlay for the frame report: frame times, the slowest operations, and heap use. */
export function formatOverlay(report: ProfileReport, heap: { heapUsed: number } | null = null): string {
  const lines: string[] = [];
  lines.push(`frames ${report.frameCount} | avg ${report.averageFrameTime.toFixed(2)} ms | min ${report.minFrameTime.toFixed(2)} | max ${report.maxFrameTime.toFixed(2)}`);
  const top = Object.entries(report.samples)
    .filter(([name]) => name !== "frame")
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 3);
  for (const [name, st] of top) lines.push(`${name}: avg ${st.average.toFixed(2)} ms over ${st.count}`);
  if (heap) lines.push(`heap ${(heap.heapUsed / 1048576).toFixed(1)} MiB`);
  return lines.join("\n");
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
