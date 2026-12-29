export type Status = 'success' | 'failure' | 'running';
export declare class Blackboard {
    private data;
    set<T>(key: string, value: T): void;
    get<T>(key: string, fallback?: T): T | undefined;
    has(key: string): boolean;
    erase(key: string): void;
    clear(): void;
}
export interface TickContext {
    blackboard: Blackboard;
    delta: number;
    now: number;
}
export declare abstract class Task {
    abstract tick(ctx: TickContext): Status;
}
export declare class Action extends Task {
    private fn;
    constructor(fn: (ctx: TickContext) => Status);
    tick(ctx: TickContext): Status;
}
export declare class Condition extends Task {
    private fn;
    constructor(fn: (ctx: TickContext) => boolean);
    tick(ctx: TickContext): Status;
}
export declare class Sequence extends Task {
    children: Task[];
    constructor(children: Task[]);
    tick(c: TickContext): Status;
}
export declare class Selector extends Task {
    children: Task[];
    constructor(children: Task[]);
    tick(c: TickContext): Status;
}
export declare class Inverter extends Task {
    child: Task;
    constructor(child: Task);
    tick(c: TickContext): Status;
}
export declare class Repeat extends Task {
    child: Task;
    count: number;
    constructor(child: Task, count?: number);
    private completed;
    tick(c: TickContext): Status;
}
export declare class Wait extends Task {
    seconds: number;
    private elapsed;
    constructor(seconds: number);
    tick(c: TickContext): Status;
}
export declare class BehaviorTree {
    root: Task;
    blackboard: Blackboard;
    constructor(root: Task, blackboard?: Blackboard);
    tick(delta: number, now?: number): Status;
}
export declare class StateMachine {
    private states;
    private transitions;
    current?: string;
    readonly blackboard: Blackboard;
    addState(name: string, update: (ctx: TickContext) => void): void;
    addTransition(from: string, to: string, when: (ctx: TickContext) => boolean): void;
    tick(delta: number, now?: number): void;
}
