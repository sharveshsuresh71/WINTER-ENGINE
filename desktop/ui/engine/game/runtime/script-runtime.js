/** Compiles and runs trusted project-authored JavaScript with a capability-limited API object. */
export class RuntimeScriptSystem {
    constructor(apiFactory, maxDiagnostics = 200) {
        this.apiFactory = apiFactory;
        this.maxDiagnostics = maxDiagnostics;
        this.scripts = new Map();
        this.diagnostics = [];
        this.elapsed = 0;
        this.frame = 0;
    }
    get time() { return this.elapsed; }
    get frameNumber() { return this.frame; }
    getDiagnostics() { return this.diagnostics.slice(); }
    clearDiagnostics() { this.diagnostics.length = 0; }
    add(definition) {
        if (!definition.id.trim())
            throw new Error("Script id must not be empty");
        if (this.scripts.has(definition.id))
            throw new Error(`Script "${definition.id}" already exists`);
        const hooks = this.compile(definition);
        this.scripts.set(definition.id, {
            definition: { ...definition },
            hooks,
            started: false,
            failed: false,
        });
    }
    /** Replace a script atomically. The old script is stopped before the new one starts. */
    replace(definition) {
        this.remove(definition.id);
        this.add(definition);
    }
    remove(id) {
        const active = this.scripts.get(id);
        if (!active)
            return false;
        if (active.started && active.hooks.onStop)
            this.invoke(active, "stop", (api) => active.hooks.onStop(api));
        this.scripts.delete(id);
        return true;
    }
    /**
     * Clears a script's failed state and runs its start hook again. Use after the script was fixed or
     * after the cause of the failure is gone. Returns false when the script had not failed.
     */
    retry(id) {
        const script = this.require(id);
        if (!script.failed)
            return false;
        script.failed = false;
        script.started = false;
        if (script.definition.enabled === false)
            return true;
        if (script.hooks.onStart && !this.invoke(script, "start", (api) => script.hooks.onStart(api)))
            return true;
        script.started = true;
        return true;
    }
    setEnabled(id, enabled) {
        const script = this.require(id);
        script.definition.enabled = enabled;
        if (!enabled && script.started) {
            if (script.hooks.onStop)
                this.invoke(script, "stop", (api) => script.hooks.onStop(api));
            script.started = false;
        }
    }
    start() {
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || script.started || script.failed)
                continue;
            if (script.hooks.onStart) {
                if (!this.invoke(script, "start", (api) => script.hooks.onStart(api)))
                    continue;
            }
            script.started = true;
        }
    }
    update(deltaSeconds) {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0)
            throw new RangeError("deltaSeconds must be a finite non-negative number");
        const dt = Math.min(deltaSeconds, 0.1);
        this.elapsed += dt;
        this.frame++;
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || !script.started || script.failed || !script.hooks.onUpdate)
                continue;
            this.invoke(script, "update", (api) => script.hooks.onUpdate(api), dt);
        }
    }
    dispatch(name, payload) {
        for (const script of this.scripts.values()) {
            if (script.definition.enabled === false || !script.started || script.failed || !script.hooks.onEvent)
                continue;
            this.invoke(script, "event", (api) => script.hooks.onEvent(api, name, payload));
        }
    }
    stop() {
        for (const script of this.scripts.values()) {
            if (script.started && script.hooks.onStop)
                this.invoke(script, "stop", (api) => script.hooks.onStop(api));
            script.started = false;
        }
    }
    compile(definition) {
        try {
            // Scripts are trusted project files. Do not execute code from untrusted sources.
            const factory = new Function("api", `"use strict";\n${definition.source}\n`);
            const result = factory(this.apiFactory(definition, 0, this.elapsed));
            if (!result || typeof result !== "object")
                throw new Error("Script must return an object containing lifecycle hooks");
            const hooks = result;
            for (const hook of ["onStart", "onUpdate", "onEvent", "onStop"]) {
                if (hooks[hook] !== undefined && typeof hooks[hook] !== "function")
                    throw new Error(`${hook} must be a function`);
            }
            return hooks;
        }
        catch (error) {
            this.record(definition.id, "compile", error);
            throw error;
        }
    }
    invoke(script, phase, callback, dt = 0) {
        try {
            callback(this.apiFactory(script.definition, dt, this.elapsed));
            return true;
        }
        catch (error) {
            this.record(script.definition.id, phase, error);
            script.failed = true;
            return false;
        }
    }
    record(scriptId, phase, error) {
        const message = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error && typeof error.stack === "string"
            ? error.stack.split("\n").slice(0, 6).join("\n")
            : undefined;
        this.diagnostics.push({ scriptId, phase, message, stack, time: this.elapsed });
        if (this.diagnostics.length > this.maxDiagnostics)
            this.diagnostics.splice(0, this.diagnostics.length - this.maxDiagnostics);
    }
    require(id) {
        const script = this.scripts.get(id);
        if (!script)
            throw new Error(`Unknown script "${id}"`);
        return script;
    }
}
