const TRANSITIONS = {
    start: { from: ["stopped"], to: "running", destructive: false },
    pause: { from: ["running"], to: "paused", destructive: false },
    resume: { from: ["paused"], to: "running", destructive: false },
    stop: { from: ["running", "paused"], to: "stopped", destructive: true },
    restart: { from: ["running", "paused"], to: "running", destructive: true },
};
export class RunControl {
    constructor() {
        this.state = "stopped";
        this.restarts = 0;
        this.listeners = [];
    }
    get current() { return this.state; }
    get restartCount() { return this.restarts; }
    onChange(fn) {
        this.listeners.push(fn);
        return () => { this.listeners = this.listeners.filter((l) => l !== fn); };
    }
    isDestructive(action) { return TRANSITIONS[action].destructive; }
    /**
     * Applies an action. A destructive action needs `approved: true`; without it the state does not change.
     * Throws for an action that is not valid from the current state.
     */
    apply(action, opts = {}) {
        const t = TRANSITIONS[action];
        if (!t)
            throw new Error(`unknown run action ${action}`);
        if (!t.from.includes(this.state))
            throw new Error(`cannot ${action} while ${this.state}`);
        if (t.destructive && opts.approved !== true)
            throw Object.assign(new Error(`${action} discards the running game and needs approval`), { code: "not_approved" });
        if (action === "restart")
            this.restarts++;
        this.state = t.to;
        for (const fn of this.listeners)
            fn(this.state, action);
        return this.state;
    }
}
