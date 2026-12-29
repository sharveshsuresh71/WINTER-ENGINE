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
    samples: Record<string, {
        count: number;
        total: number;
        min: number;
        max: number;
        average: number;
    }>;
}
/**
 * Profiler collects timing samples for named operations across frames.
 * Use `begin(name)` / `end(name)` to wrap a block of work, or `frame()` to
 * track frame boundaries. All times are in milliseconds.
 */
export declare class Profiler {
    private active;
    private samples;
    private frameNumber;
    private frameStart;
    private readonly maxSamples;
    /** Mark the start of a named operation. */
    begin(name: string): void;
    /** Mark the end of a named operation started with begin(name). */
    end(name: string): void;
    /** Start a new frame. Call once per render frame. */
    frame(): void;
    /** Get the current frame number. */
    getFrame(): number;
    /** Get all samples for a named operation. */
    samplesFor(name: string): ProfileSample[];
    /** Generate a summary report of all profiled operations. */
    report(): ProfileReport;
    /** Clear all collected samples. */
    clear(): void;
}
/** Global profiler instance shared across the engine. */
export declare const profiler: Profiler;
/** Convenience: run an async function under a profile sample. */
export declare function profile<T>(name: string, fn: () => T | Promise<T>): Promise<T>;
