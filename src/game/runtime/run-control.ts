// Run-state control for the game: stopped, running, paused. Transitions are explicit; an invalid
// transition throws. Stop and restart discard the running state, so they count as destructive and need
// approval when requested by an AI client. Read-only inspection never changes the state.
export type RunState = "stopped" | "running" | "paused";
export type RunAction = "start" | "pause" | "resume" | "stop" | "restart";

const TRANSITIONS: Record<RunAction, { from: RunState[]; to: RunState; destructive: boolean }> = {
  start: { from: ["stopped"], to: "running", destructive: false },
  pause: { from: ["running"], to: "paused", destructive: false },
  resume: { from: ["paused"], to: "running", destructive: false },
  stop: { from: ["running", "paused"], to: "stopped", destructive: true },
  restart: { from: ["running", "paused"], to: "running", destructive: true },
};

export class RunControl {
  private state: RunState = "stopped";
  private restarts = 0;
  private listeners: ((s: RunState, action: RunAction) => void)[] = [];

  get current(): RunState { return this.state; }
  get restartCount(): number { return this.restarts; }

  onChange(fn: (s: RunState, action: RunAction) => void): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter((l) => l !== fn); };
  }

  isDestructive(action: RunAction): boolean { return TRANSITIONS[action].destructive; }

  /**
   * Applies an action. A destructive action needs `approved: true`; without it the state does not change.
   * Throws for an action that is not valid from the current state.
   */
  apply(action: RunAction, opts: { approved?: boolean } = {}): RunState {
    const t = TRANSITIONS[action];
    if (!t) throw new Error(`unknown run action ${action}`);
    if (!t.from.includes(this.state)) throw new Error(`cannot ${action} while ${this.state}`);
    if (t.destructive && opts.approved !== true) throw Object.assign(new Error(`${action} discards the running game and needs approval`), { code: "not_approved" });
    if (action === "restart") this.restarts++;
    this.state = t.to;
    for (const fn of this.listeners) fn(this.state, action);
    return this.state;
  }
}
