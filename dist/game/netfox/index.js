export class InputBuffer {
    constructor() {
        this.frames = new Map();
    }
    push(frame) {
        let p = this.frames.get(frame.playerId);
        if (!p) {
            p = new Map();
            this.frames.set(frame.playerId, p);
        }
        p.set(frame.tick, frame);
    }
    get(player, tick) {
        return this.frames.get(player)?.get(tick);
    }
    getOrPredict(player, tick, predict) {
        const found = this.get(player, tick);
        if (found)
            return found;
        const prior = this.get(player, tick - 1);
        const frame = { tick, playerId: player, input: predict(prior?.input), predicted: true };
        this.push(frame);
        return frame;
    }
    confirm(player, tick, input) {
        this.push({ tick, playerId: player, input, predicted: false });
    }
    discardBefore(tick) {
        for (const p of this.frames.values()) {
            for (const t of p.keys()) {
                if (t < tick)
                    p.delete(t);
            }
        }
    }
    /**
     * Drops PREDICTED frames at `tick` and later; confirmed frames are authoritative and stay.
     * Rollback uses this so the re-simulation re-predicts from the confirmed inputs instead of
     * replaying stale guesses from the abandoned timeline.
     */
    discardPredictedFrom(tick) {
        for (const p of this.frames.values()) {
            for (const [t, frame] of p) {
                if (t >= tick && frame.predicted)
                    p.delete(t);
            }
        }
    }
}
export class SnapshotBuffer {
    constructor(capacity = 120) {
        this.capacity = capacity;
        this.snapshots = new Map();
        if (capacity < 2)
            throw new RangeError('capacity must be >= 2');
    }
    push(s) {
        this.snapshots.set(s.tick, structuredClone(s.state));
        while (this.snapshots.size > this.capacity) {
            const oldest = Math.min(...this.snapshots.keys());
            this.snapshots.delete(oldest);
        }
    }
    get(tick) {
        const s = this.snapshots.get(tick);
        return s === undefined ? undefined : structuredClone(s);
    }
    latest() {
        if (!this.snapshots.size)
            return;
        const tick = Math.max(...this.snapshots.keys());
        return { tick, state: this.get(tick) };
    }
    nearest(tick) {
        const candidates = [...this.snapshots.keys()].filter(t => t <= tick);
        if (!candidates.length)
            return;
        const t = Math.max(...candidates);
        return { tick: t, state: this.get(t) };
    }
}
export class RollbackSession {
    constructor(initial, simulate, predict, players, capacity = 120) {
        this.simulate = simulate;
        this.predict = predict;
        this.players = players;
        this.tick = 0;
        this.history = new SnapshotBuffer();
        this.inputs = new InputBuffer();
        this.state = structuredClone(initial);
        this.history = new SnapshotBuffer(capacity);
        this.history.push({ tick: 0, state: this.state });
    }
    get currentTick() {
        return this.tick;
    }
    get currentState() {
        return structuredClone(this.state);
    }
    /** The most recent recorded snapshot; the relay server broadcasts this every tick. */
    latest() {
        return this.history.latest();
    }
    /** The state recorded at `tick`, for answering client sync requests. */
    stateAt(tick) {
        return this.history.get(tick);
    }
    /** The player ids this session accepts input from. */
    getPlayerIds() {
        return [...this.players];
    }
    submitInput(player, tick, input) {
        if (!this.players.includes(player))
            throw new Error(`unknown player ${player}`);
        const was = this.inputs.get(player, tick);
        this.inputs.confirm(player, tick, input);
        if (was?.predicted && tick <= this.tick)
            this.rollback(tick);
    }
    advance() {
        const next = this.tick + 1;
        const map = new Map();
        for (const p of this.players) {
            map.set(p, this.inputs.getOrPredict(p, next, this.predict).input);
        }
        this.state = this.simulate(this.state, map, next);
        this.tick = next;
        this.history.push({ tick: this.tick, state: this.state });
        return this.currentState;
    }
    rollback(from) {
        const target = this.history.latest()?.tick ?? this.tick;
        const base = this.history.get(from - 1);
        if (base === undefined)
            return;
        // Predicted input frames at and after `from` belong to the abandoned timeline. Drop them so
        // the re-simulation re-predicts from the confirmed inputs; keeping them made getOrPredict
        // replay stale guesses and the resimulated state froze at the first confirmed tick.
        this.inputs.discardPredictedFrom(from);
        this.state = base;
        this.tick = from - 1;
        while (this.tick < target)
            this.advance();
    }
}
export function interpolateState(a, b, alpha) {
    const t = Math.max(0, Math.min(1, alpha));
    const out = { ...a };
    for (const k of Object.keys(a)) {
        if (typeof a[k] === 'number' && typeof b[k] === 'number') {
            out[k] = (a[k] * (1 - t) + b[k] * t);
        }
    }
    return out;
}
export class TickClock {
    constructor(tickRate = 60) {
        this.tickRate = tickRate;
        this.accumulator = 0;
        this.tick = 0;
        if (tickRate <= 0)
            throw new RangeError('tickRate must be positive');
    }
    advance(deltaSeconds, step, maxSteps = 8) {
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
