export type Tick = number;
export interface InputFrame<T> {
    tick: Tick;
    playerId: string;
    input: T;
    predicted: boolean;
}
export declare class InputBuffer<T> {
    private frames;
    push(frame: InputFrame<T>): void;
    get(player: string, tick: Tick): InputFrame<T> | undefined;
    getOrPredict(player: string, tick: Tick, predict: (previous: T | undefined) => T): InputFrame<T>;
    confirm(player: string, tick: Tick, input: T): void;
    discardBefore(tick: Tick): void;
}
export interface Snapshot<S> {
    tick: Tick;
    state: S;
}
export declare class SnapshotBuffer<S> {
    capacity: number;
    private snapshots;
    constructor(capacity?: number);
    push(s: Snapshot<S>): void;
    get(tick: Tick): S | undefined;
    latest(): Snapshot<S> | undefined;
    nearest(tick: Tick): Snapshot<S> | undefined;
}
export declare class RollbackSession<S, I> {
    private simulate;
    private predict;
    private players;
    private state;
    private tick;
    private history;
    readonly inputs: InputBuffer<I>;
    constructor(initial: S, simulate: (state: S, inputs: ReadonlyMap<string, I>, tick: Tick) => S, predict: (previous: I | undefined) => I, players: string[], capacity?: number);
    get currentTick(): number;
    get currentState(): S;
    submitInput(player: string, tick: Tick, input: I): void;
    advance(): S;
    private rollback;
}
export declare function interpolateState<T extends Record<string, number>>(a: T, b: T, alpha: number): T;
export declare class TickClock {
    tickRate: number;
    private accumulator;
    private tick;
    constructor(tickRate?: number);
    advance(deltaSeconds: number, step: (tick: Tick, dt: number) => void, maxSteps?: number): {
        tick: number;
        steps: number;
        alpha: number;
    };
}
