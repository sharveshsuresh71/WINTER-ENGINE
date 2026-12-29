export class Blackboard {
    constructor() {
        this.data = new Map();
    }
    set(key, value) { this.data.set(key, value); }
    get(key, fallback) { return (this.data.has(key) ? this.data.get(key) : fallback); }
    has(key) { return this.data.has(key); }
    erase(key) { this.data.delete(key); }
    clear() { this.data.clear(); }
}
export class Task {
}
export class Action extends Task {
    constructor(fn) {
        super();
        this.fn = fn;
    }
    tick(ctx) { return this.fn(ctx); }
}
export class Condition extends Task {
    constructor(fn) {
        super();
        this.fn = fn;
    }
    tick(ctx) { return this.fn(ctx) ? 'success' : 'failure'; }
}
export class Sequence extends Task {
    constructor(children) {
        super();
        this.children = children;
    }
    tick(c) { for (const child of this.children) {
        const s = child.tick(c);
        if (s !== 'success')
            return s;
    } return 'success'; }
}
export class Selector extends Task {
    constructor(children) {
        super();
        this.children = children;
    }
    tick(c) { for (const child of this.children) {
        const s = child.tick(c);
        if (s !== 'failure')
            return s;
    } return 'failure'; }
}
export class Inverter extends Task {
    constructor(child) {
        super();
        this.child = child;
    }
    tick(c) { const s = this.child.tick(c); return s === 'success' ? 'failure' : s === 'failure' ? 'success' : 'running'; }
}
export class Repeat extends Task {
    constructor(child, count = Infinity) {
        super();
        this.child = child;
        this.count = count;
        this.completed = 0;
    }
    tick(c) { if (this.completed >= this.count) {
        this.completed = 0;
        return 'success';
    } const s = this.child.tick(c); if (s === 'running' || s === 'failure') {
        if (s === 'failure')
            this.completed = 0;
        return s;
    } this.completed++; if (this.completed >= this.count) {
        this.completed = 0;
        return 'success';
    } return 'running'; }
}
export class Wait extends Task {
    constructor(seconds) {
        super();
        this.seconds = seconds;
        this.elapsed = 0;
        if (seconds < 0)
            throw new RangeError('seconds must be >= 0');
    }
    tick(c) { this.elapsed += c.delta; if (this.elapsed >= this.seconds) {
        this.elapsed = 0;
        return 'success';
    } return 'running'; }
}
export class BehaviorTree {
    constructor(root, blackboard = new Blackboard()) {
        this.root = root;
        this.blackboard = blackboard;
    }
    tick(delta, now = Date.now() / 1000) { return this.root.tick({ blackboard: this.blackboard, delta: Math.max(0, delta), now }); }
}
export class StateMachine {
    constructor() {
        this.states = new Map();
        this.transitions = new Map();
        this.blackboard = new Blackboard();
    }
    addState(name, update) { this.states.set(name, update); if (!this.current)
        this.current = name; }
    addTransition(from, to, when) { if (!this.states.has(from) || !this.states.has(to))
        throw new Error('Both transition states must exist'); const list = this.transitions.get(from) ?? []; list.push({ to, when }); this.transitions.set(from, list); }
    tick(delta, now = Date.now() / 1000) { if (!this.current)
        return; const ctx = { blackboard: this.blackboard, delta: Math.max(0, delta), now }; for (const t of this.transitions.get(this.current) ?? [])
        if (t.when(ctx)) {
            this.current = t.to;
            break;
        } this.states.get(this.current)?.(ctx); }
}
