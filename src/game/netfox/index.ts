export type Tick = number;

export interface InputFrame<T> {
  tick: Tick;
  playerId: string;
  input: T;
  predicted: boolean;
}

export class InputBuffer<T> {
  private frames = new Map<string, Map<Tick, InputFrame<T>>>();

  push(frame: InputFrame<T>): void {
    let p = this.frames.get(frame.playerId);
    if (!p) {
      p = new Map();
      this.frames.set(frame.playerId, p);
    }
    p.set(frame.tick, frame);
  }

  get(player: string, tick: Tick): InputFrame<T> | undefined {
    return this.frames.get(player)?.get(tick);
  }

  getOrPredict(player: string, tick: Tick, predict: (previous: T | undefined) => T): InputFrame<T> {
    const found = this.get(player, tick);
    if (found) return found;
    const prior = this.get(player, tick - 1);
    const frame = { tick, playerId: player, input: predict(prior?.input), predicted: true };
    this.push(frame);
    return frame;
  }

  confirm(player: string, tick: Tick, input: T): void {
    this.push({ tick, playerId: player, input, predicted: false });
  }

  discardBefore(tick: Tick): void {
    for (const p of this.frames.values()) {
      for (const t of p.keys()) {
        if (t < tick) p.delete(t);
      }
    }
  }

  /**
   * Drops PREDICTED frames at `tick` and later; confirmed frames are authoritative and stay.
   * Rollback uses this so the re-simulation re-predicts from the confirmed inputs instead of
   * replaying stale guesses from the abandoned timeline.
   */
  discardPredictedFrom(tick: Tick): void {
    for (const p of this.frames.values()) {
      for (const [t, frame] of p) {
        if (t >= tick && frame.predicted) p.delete(t);
      }
    }
  }
}

export interface Snapshot<S> {
  tick: Tick;
  state: S;
}

export class SnapshotBuffer<S> {
  private snapshots = new Map<Tick, S>();

  constructor(public capacity = 120) {
    if (capacity < 2) throw new RangeError('capacity must be >= 2');
  }

  push(s: Snapshot<S>): void {
    this.snapshots.set(s.tick, structuredClone(s.state));
    while (this.snapshots.size > this.capacity) {
      const oldest = Math.min(...this.snapshots.keys());
      this.snapshots.delete(oldest);
    }
  }

  get(tick: Tick): S | undefined {
    const s = this.snapshots.get(tick);
    return s === undefined ? undefined : structuredClone(s);
  }

  latest(): Snapshot<S> | undefined {
    if (!this.snapshots.size) return;
    const tick = Math.max(...this.snapshots.keys());
    return { tick, state: this.get(tick)! };
  }

  nearest(tick: Tick): Snapshot<S> | undefined {
    const candidates = [...this.snapshots.keys()].filter(t => t <= tick);
    if (!candidates.length) return;
    const t = Math.max(...candidates);
    return { tick: t, state: this.get(t)! };
  }
}

export class RollbackSession<S, I> {
  private state: S;
  private tick = 0;
  private history = new SnapshotBuffer<S>();
  readonly inputs = new InputBuffer<I>();

  constructor(
    initial: S,
    private simulate: (state: S, inputs: ReadonlyMap<string, I>, tick: Tick) => S,
    private predict: (previous: I | undefined) => I,
    private players: string[],
    capacity = 120
  ) {
    this.state = structuredClone(initial);
    this.history = new SnapshotBuffer(capacity);
    this.history.push({ tick: 0, state: this.state });
  }

  get currentTick(): Tick {
    return this.tick;
  }

  get currentState(): S {
    return structuredClone(this.state);
  }

  /** The most recent recorded snapshot; the relay server broadcasts this every tick. */
  latest(): Snapshot<S> | undefined {
    return this.history.latest();
  }

  /** The state recorded at `tick`, for answering client sync requests. */
  stateAt(tick: Tick): S | undefined {
    return this.history.get(tick);
  }

  /** The player ids this session accepts input from. */
  getPlayerIds(): string[] {
    return [...this.players];
  }

  submitInput(player: string, tick: Tick, input: I): void {
    if (!this.players.includes(player)) throw new Error(`unknown player ${player}`);
    const was = this.inputs.get(player, tick);
    this.inputs.confirm(player, tick, input);
    if (was?.predicted && tick <= this.tick) this.rollback(tick);
  }

  advance(): S {
    const next = this.tick + 1;
    const map = new Map<string, I>();
    for (const p of this.players) {
      map.set(p, this.inputs.getOrPredict(p, next, this.predict).input);
    }
    this.state = this.simulate(this.state, map, next);
    this.tick = next;
    this.history.push({ tick: this.tick, state: this.state });
    return this.currentState;
  }

  private rollback(from: Tick): void {
    const target = this.history.latest()?.tick ?? this.tick;
    const base = this.history.get(from - 1);
    if (base === undefined) return;
    // Predicted input frames at and after `from` belong to the abandoned timeline. Drop them so
    // the re-simulation re-predicts from the confirmed inputs; keeping them made getOrPredict
    // replay stale guesses and the resimulated state froze at the first confirmed tick.
    this.inputs.discardPredictedFrom(from);
    this.state = base;
    this.tick = from - 1;
    while (this.tick < target) this.advance();
  }
}

export function interpolateState<T extends Record<string, number>>(
  a: T,
  b: T,
  alpha: number
): T {
  const t = Math.max(0, Math.min(1, alpha));
  const out = { ...a };
  for (const k of Object.keys(a) as (keyof T)[]) {
    if (typeof a[k] === 'number' && typeof b[k] === 'number') {
      out[k] = ((a[k] as number) * (1 - t) + (b[k] as number) * t) as T[keyof T];
    }
  }
  return out;
}

export class TickClock {
  private accumulator = 0;
  private tick = 0;

  constructor(public tickRate = 60) {
    if (tickRate <= 0) throw new RangeError('tickRate must be positive');
  }

  advance(
    deltaSeconds: number,
    step: (tick: Tick, dt: number) => void,
    maxSteps = 8
  ): { tick: Tick; steps: number; alpha: number } {
    this.accumulator += Math.max(0, deltaSeconds);
    const dt = 1 / this.tickRate;
    let steps = 0;
    while (this.accumulator >= dt && steps < maxSteps) {
      this.accumulator -= dt;
      step(++this.tick, dt);
      steps++;
    }
    return { tick: this.tick, steps, alpha: this.accumulator / dt };
  }
}

export * from './transport.js';
export * from './play-integration.js';