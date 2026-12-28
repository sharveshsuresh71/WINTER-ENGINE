/**
 * WINTER runtime scripting.
 *
 * Project scripts are trusted JavaScript authored by the project developer. This runtime
 * deliberately exposes a small capability API, lifecycle hooks, deterministic update ordering,
 * and per-script fault isolation. It is NOT a security sandbox for untrusted downloaded code.
 */
export type ScriptValue = string | number | boolean | null | ScriptValue[] | { [key: string]: ScriptValue };
export type ScriptEntityId = string | number;

export interface ScriptEntityApi {
    getPosition(id: ScriptEntityId): readonly [number, number, number] | null;
    setPosition(id: ScriptEntityId, value: readonly [number, number, number]): void;
    getRotation?(id: ScriptEntityId): readonly [number, number, number, number] | null;
    setRotation?(id: ScriptEntityId, value: readonly [number, number, number, number]): void;
    isEnabled?(id: ScriptEntityId): boolean;
    setEnabled?(id: ScriptEntityId, enabled: boolean): void;
}

export interface ScriptInputApi {
    isDown?(code: string): boolean;
    wasPressed?(code: string): boolean;
    pointer?(): { x: number; y: number; buttons: number };
}

export interface ScriptLogger {
    info(...values: unknown[]): void;
    warn(...values: unknown[]): void;
    error(...values: unknown[]): void;
}

export interface ScriptApi {
    readonly entity: ScriptEntityApi;
    readonly input: ScriptInputApi;
    readonly deltaTime: number;
    readonly elapsedTime: number;
    readonly logger: ScriptLogger;
    findEntity?(name: string): ScriptEntityId | null;
    emit?(name: string, payload?: ScriptValue): void;
    get?(key: string): ScriptValue | undefined;
    set?(key: string, value: ScriptValue): void;
}

export interface ScriptHooks {
    onStart?(api: ScriptApi): void;
    onUpdate?(api: ScriptApi): void;
    onEvent?(api: ScriptApi, name: string, payload?: ScriptValue): void;
    onStop?(api: ScriptApi): void;
}

export interface ScriptDefinition {
    id: string;
    entityId?: ScriptEntityId;
    enabled?: boolean;
    source: string;
}

export interface ScriptDiagnostic {
    scriptId: string;
    phase: "compile" | "start" | "update" | "event" | "stop";
    message: string;
    /** First lines of the error's stack trace, when the error has one. */
    stack?: string;
    time: number;
}

interface ActiveScript {
    definition: ScriptDefinition;
    hooks: ScriptHooks;
    started: boolean;
    failed: boolean;
}

/** Compiles and runs trusted project-authored JavaScript with a capability-limited API object. */
export class RuntimeScriptSystem {
    private readonly scripts = new Map<string, ActiveScript>();
    private readonly diagnostics: ScriptDiagnostic[] = [];
    private elapsed = 0;
    private frame = 0;

    constructor(
        private readonly apiFactory: (definition: ScriptDefinition, deltaTime: number, elapsedTime: number) => ScriptApi,
        private readonly maxDiagnostics = 200,
    ) {}

    get time(): number { return this.elapsed; }
    get frameNumber(): number { return this.frame; }
    getDiagnostics(): readonly ScriptDiagnostic[] { return this.diagnostics.slice(); }
    clearDiagnostics(): void { this.diagnostics.length = 0; }

    add(definition: ScriptDefinition): void {
        if (!definition.id.trim()) throw new Error("Script id must not be empty");
        if (this.scripts.has(definition.id)) throw new Error(`Script "${definition.id}" already exists`);
        const hooks = this.compile(definition);
        this.scripts.set(definition.id, {
            definition: { ...definition },
            hooks,
            started: false,
            failed: false,
        });
    }

    /** Replace a script atomically. The old script is stopped before the new one starts. */
    replace(definition: ScriptDefinition): void {
        this.remove(definition.id);
        this.add(definition);
    }

    remove(id: string): boolean {
        const active = this.scripts.get(id);
        if (!active) return false;
        if (active.started && active.hooks.onStop) this.invoke(active, "stop", (api) => active.hooks.onStop!(api));
        this.scripts.delete(id);
        return true;
    }

    /**
     * Clears a script's failed state and runs its start hook again. Use after the script was fixed or
     * after the cause of the failure is gone. Returns false when the script had not failed.
     */
    retry(id: string): boolean {
        const script = this.require(id);
        if (!script.failed) return false;
        script.failed = false;
        script.started = false;
        if (script.definition.enabled === false) return true;
        if (script.hooks.onStart && !this.invoke(script, "start", (api) => script.hooks.onStart!(api))) return true;
        script.started = true;
        return true;
    }

    setEnabled(id: string, enabled: boolean): void {
        const script = this.require(id);
        script.definition.enabled = enabled;
        if (!enabled && script.started) {
            if (script.hooks.onStop) this.invoke(script, "stop", (api) => script.hooks.onStop!(api));
            script.started = false;
        }
    }

    start(): void {
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || script.started || script.failed) continue;
            if (script.hooks.onStart) {
                if (!this.invoke(script, "start", (api) => script.hooks.onStart!(api))) continue;
            }
            script.started = true;
        }
    }

    update(deltaSeconds: number): void {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new RangeError("deltaSeconds must be a finite non-negative number");
        const dt = Math.min(deltaSeconds, 0.1);
        this.elapsed += dt;
        this.frame++;
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || !script.started || script.failed || !script.hooks.onUpdate) continue;
            this.invoke(script, "update", (api) => script.hooks.onUpdate!(api), dt);
        }
    }

    dispatch(name: string, payload?: ScriptValue): void {
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || !script.started || script.failed || !script.hooks.onEvent) continue;
            this.invoke(script, "event", (api) => script.hooks.onEvent!(api, name, payload));
        }
    }

    stop(): void {
        for (const script of this.scripts.values()) {
            if (script.started && script.hooks.onStop) this.invoke(script, "stop", (api) => script.hooks.onStop!(api));
            script.started = false;
        }
    }

    private compile(definition: ScriptDefinition): ScriptHooks {
        try {
            // Scripts are trusted project files. Do not execute code from untrusted sources.
            const factory = new Function("api", `"use strict";\n${definition.source}\n`) as (api: ScriptApi) => unknown;
            const result = factory(this.apiFactory(definition, 0, this.elapsed));
            if (!result || typeof result !== "object") throw new Error("Script must return an object containing lifecycle hooks");
            const hooks = result as ScriptHooks;
            for (const hook of ["onStart", "onUpdate", "onEvent", "onStop"] as const) {
                if (hooks[hook] !== undefined && typeof hooks[hook] !== "function") throw new Error(`${hook} must be a function`);
            }
            return hooks;
        } catch (error) {
            this.record(definition.id, "compile", error);
            throw error;
        }
    }

    private invoke(script: ActiveScript, phase: ScriptDiagnostic["phase"], callback: (api: ScriptApi) => void, dt = 0): boolean {
        try {
            callback(this.apiFactory(script.definition, dt, this.elapsed));
            return true;
        } catch (error) {
            this.record(script.definition.id, phase, error);
            script.failed = true;
            return false;
        }
    }

    private record(scriptId: string, phase: ScriptDiagnostic["phase"], error: unknown): void {
        const message = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error && typeof error.stack === "string"
            ? error.stack.split("\n").slice(0, 6).join("\n")
            : undefined;
        this.diagnostics.push({ scriptId, phase, message, stack, time: this.elapsed });
        if (this.diagnostics.length > this.maxDiagnostics) this.diagnostics.splice(0, this.diagnostics.length - this.maxDiagnostics);
    }

    private require(id: string): ActiveScript {
        const script = this.scripts.get(id);
        if (!script) throw new Error(`Unknown script "${id}"`);
        return script;
    }
}
