// Animation state machine: states own one clip each; transitions are guarded by parameter
// conditions and an optional exit time (normalised 0..1 of the source clip). A transition blends
// from the outgoing pose to the incoming clip over `duration` seconds (crossfade). Works on the
// plain animation data in animation.ts, so it is deterministic and testable in Node.
import { sampleClip, blendPoses } from "./animation.js";
const OPS = new Set([
    "greater", "greaterOrEqual", "less", "lessOrEqual", "equals", "notEquals", "true", "false", "trigger",
]);
function isTriggerOp(op) {
    return op === "true" || op === "false" || op === "trigger";
}
export class AnimationStateMachine {
    constructor(skeleton, def) {
        this.states = new Map();
        this.params = new Map();
        this.currentTime = 0;
        this.fade = null;
        this.elapsed = 0;
        this.events = [];
        if (!def || !Array.isArray(def.states) || def.states.length === 0)
            throw new Error("state machine needs at least one state");
        this.skeleton = skeleton;
        for (const state of def.states) {
            if (!state || typeof state.name !== "string" || !state.name.trim())
                throw new Error("every state needs a non-empty name");
            if (this.states.has(state.name))
                throw new Error(`state "${state.name}" is defined more than once`);
            if (!state.clip)
                throw new Error(`state "${state.name}" has no clip`);
            const speed = state.speed ?? 1;
            if (!Number.isFinite(speed) || speed < 0)
                throw new Error(`state "${state.name}" speed must be a finite non-negative number`);
            this.states.set(state.name, { name: state.name, clip: state.clip, loop: state.loop, speed });
        }
        if (!this.states.has(def.initial))
            throw new Error(`initial state "${def.initial}" does not exist`);
        this.current = def.initial;
        for (const [name, value] of Object.entries(def.parameters ?? {}))
            this.params.set(name, value);
        this.transitions = def.transitions.map((t, index) => this.validateTransition(t, index));
        for (const t of this.transitions)
            this.validateConditions(t);
    }
    get state() { return this.current; }
    get time() { return this.currentTime; }
    get elapsedTime() { return this.elapsed; }
    transitionLog() { return this.events.slice(); }
    /** Adds or replaces a parameter. Unknown parameters referenced by transitions are rejected at construction. */
    setParameter(name, value) {
        if (typeof value === "number" && !Number.isFinite(value))
            throw new Error(`parameter "${name}" must be a finite number or a boolean`);
        if (typeof value !== "number" && typeof value !== "boolean")
            throw new Error(`parameter "${name}" must be a finite number or a boolean`);
        this.params.set(name, value);
    }
    getParameter(name) { return this.params.get(name); }
    /** Raises a trigger parameter (boolean true). The next transition that fires on it consumes it (sets false). */
    setTrigger(name, on = true) { this.params.set(name, on); }
    snapshot() {
        const state = this.states.get(this.current);
        return {
            state: this.current,
            ...(this.fade ? { fadingFrom: this.fade.from } : {}),
            time: this.currentTime,
            phase: this.phaseOf(state),
            transitionProgress: this.fade ? Math.min(1, this.fade.elapsed / Math.max(this.fade.duration, 1e-9)) : 0,
        };
    }
    /** Immediately jumps to a state (bypassing conditions), optionally with a crossfade. */
    play(name, duration = 0) {
        this.beginTransition(name, duration, true);
    }
    update(deltaSeconds) {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0)
            throw new RangeError("deltaSeconds must be a finite non-negative number");
        const dt = deltaSeconds;
        this.elapsed += dt;
        if (this.fade) {
            this.fade.elapsed += dt;
            if (this.fade.elapsed >= this.fade.duration)
                this.fade = null;
        }
        const state = this.states.get(this.current);
        this.currentTime += dt * (state.speed ?? 1);
        // Advance at most one transition per update. A transition that starts a fade finishes before the
        // next one is considered, so a state change never chains through several states in one frame.
        if (!this.fade) {
            const next = this.pickTransition(state);
            if (next) {
                this.consumeTriggers(next);
                this.beginTransition(next.to, next.duration ?? 0, false);
            }
        }
        const active = this.states.get(this.current);
        const incoming = this.sample(active, this.currentTime);
        if (!this.fade)
            return incoming;
        const t = Math.min(1, Math.max(0, this.fade.elapsed / this.fade.duration));
        const smooth = t * t * (3 - 2 * t);
        return blendPoses(this.fade.fromPose, incoming, smooth);
    }
    sample(state, time) {
        const loop = state.loop ?? state.clip.loop ?? true;
        const clip = loop === (state.clip.loop ?? true) ? state.clip : { ...state.clip, loop };
        return sampleClip(this.skeleton, clip, time);
    }
    phaseOf(state) {
        const d = state.clip.duration;
        if (!(d > 0))
            return 1;
        const loop = state.loop ?? state.clip.loop ?? true;
        return loop ? ((this.currentTime % d) + d) % d / d : Math.min(1, this.currentTime / d);
    }
    beginTransition(to, duration, resetTime) {
        const target = this.states.get(to);
        if (!target)
            throw new Error(`unknown state "${to}"`);
        if (duration < 0 || !Number.isFinite(duration))
            throw new Error("transition duration must be a finite non-negative number");
        if (to === this.current && !this.fade) {
            if (resetTime)
                this.currentTime = 0;
            return;
        }
        const previous = this.states.get(this.current);
        const from = this.current;
        const fromPose = this.fade
            ? blendPoses(this.fade.fromPose, this.sample(previous, this.currentTime), this.fade.elapsed / this.fade.duration)
            : this.sample(previous, this.currentTime);
        this.current = to;
        if (resetTime)
            this.currentTime = 0;
        else
            this.currentTime = 0;
        this.fade = duration > 0 ? { from, fromPose, elapsed: 0, duration } : null;
        this.events.push({ from, to, time: this.elapsed });
    }
    pickTransition(state) {
        const ordered = this.transitions
            .map((t, index) => ({ t, index }))
            .sort((a, b) => (b.t.priority ?? 0) - (a.t.priority ?? 0) || a.index - b.index);
        for (const { t } of ordered) {
            if (t.from !== "any" && t.from !== state.name)
                continue;
            if (t.from === "any" && t.to === state.name)
                continue;
            if (t.exitTime !== undefined && this.phaseOf(state) < t.exitTime)
                continue;
            if (!this.conditionsPass(t))
                continue;
            return t;
        }
        return null;
    }
    conditionsPass(t) {
        for (const c of t.conditions ?? []) {
            const actual = this.params.get(c.parameter);
            if (actual === undefined)
                return false;
            const expected = c.value;
            switch (c.op) {
                case "trigger":
                case "true":
                    if (actual !== true)
                        return false;
                    break;
                case "false":
                    if (actual !== false)
                        return false;
                    break;
                case "greater":
                    if (typeof actual !== "number" || typeof expected !== "number" || !(actual > expected))
                        return false;
                    break;
                case "greaterOrEqual":
                    if (typeof actual !== "number" || typeof expected !== "number" || !(actual >= expected))
                        return false;
                    break;
                case "less":
                    if (typeof actual !== "number" || typeof expected !== "number" || !(actual < expected))
                        return false;
                    break;
                case "lessOrEqual":
                    if (typeof actual !== "number" || typeof expected !== "number" || !(actual <= expected))
                        return false;
                    break;
                case "equals":
                    if (actual !== expected)
                        return false;
                    break;
                case "notEquals":
                    if (actual === expected)
                        return false;
                    break;
            }
        }
        return true;
    }
    /** Triggers (boolean conditions using op "trigger" or "true") are consumed once their transition fires. */
    consumeTriggers(t) {
        for (const c of t.conditions ?? []) {
            if (c.op === "trigger" || c.op === "true") {
                if (this.params.get(c.parameter) === true)
                    this.params.set(c.parameter, false);
            }
        }
    }
    validateTransition(t, index) {
        if (!t || typeof t !== "object")
            throw new Error(`transition ${index} is not an object`);
        if (t.from !== "any" && !this.states.has(t.from))
            throw new Error(`transition ${index} leaves unknown state "${t.from}"`);
        if (!this.states.has(t.to))
            throw new Error(`transition ${index} enters unknown state "${t.to}"`);
        if (t.exitTime !== undefined && !(Number.isFinite(t.exitTime) && t.exitTime >= 0 && t.exitTime <= 1)) {
            throw new Error(`transition ${index} exitTime must be between 0 and 1`);
        }
        if (t.duration !== undefined && !(Number.isFinite(t.duration) && t.duration >= 0)) {
            throw new Error(`transition ${index} duration must be a finite non-negative number`);
        }
        return t;
    }
    validateConditions(t) {
        for (const c of t.conditions ?? []) {
            if (!c || typeof c.parameter !== "string" || !c.parameter)
                throw new Error(`transition ${t.from}->${t.to} has a condition without a parameter name`);
            if (!OPS.has(c.op))
                throw new Error(`transition ${t.from}->${t.to} has unknown condition op "${c.op}"`);
            if (!isTriggerOp(c.op)) {
                const numeric = ["greater", "greaterOrEqual", "less", "lessOrEqual"].includes(c.op);
                if (numeric ? typeof c.value !== "number" || !Number.isFinite(c.value) : typeof c.value !== "number" && typeof c.value !== "boolean" && c.op !== "equals" && c.op !== "notEquals") {
                    throw new Error(`transition ${t.from}->${t.to} condition on "${c.parameter}" needs a comparison value`);
                }
                if (c.value === undefined)
                    throw new Error(`transition ${t.from}->${t.to} condition on "${c.parameter}" needs a comparison value`);
            }
        }
    }
}
/** Convenience helper: one-shot evaluation of conditions (exposed for hosts that preview a transition). */
export function conditionHolds(actual, c) {
    if (actual === undefined)
        return false;
    switch (c.op) {
        case "trigger":
        case "true": return actual === true;
        case "false": return actual === false;
        case "greater": return typeof actual === "number" && typeof c.value === "number" && actual > c.value;
        case "greaterOrEqual": return typeof actual === "number" && typeof c.value === "number" && actual >= c.value;
        case "less": return typeof actual === "number" && typeof c.value === "number" && actual < c.value;
        case "lessOrEqual": return typeof actual === "number" && typeof c.value === "number" && actual <= c.value;
        case "equals": return actual === c.value;
        case "notEquals": return actual !== c.value;
        default: return false;
    }
}
