export interface FixedLoopOptions {
    step?: number;
    maxFrame?: number;
    update: (dt: number) => void;
    render?: (alpha: number) => void;
    now?: () => number;
}
export declare class FixedLoop {
    step: number;
    maxFrame: number;
    update: (dt: number) => void;
    render?: (alpha: number) => void;
    now: () => number;
    acc: number;
    last: number | null;
    ticks: number;
    raf: unknown;
    constructor({ step, maxFrame, update, render, now }: FixedLoopOptions);
    /** Advance by wall-clock time `elapsed` (seconds). Returns number of fixed steps run. */
    frame(elapsed: number): number;
    start(): void;
    stop(): void;
}
