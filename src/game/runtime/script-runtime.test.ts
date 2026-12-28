import { describe, expect, it } from "vitest";
import { RuntimeScriptSystem, type ScriptApi, type ScriptDefinition } from "./script-runtime.js";

function harness() {
    const calls: string[] = [];
    const apiFactory = (_definition: ScriptDefinition, dt: number, elapsed: number): ScriptApi => ({
        entity: {
            getPosition: () => [0, 0, 0],
            setPosition: () => calls.push("position"),
        },
        input: { isDown: (code) => code === "KeyW" },
        deltaTime: dt,
        elapsedTime: elapsed,
        logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
        emit: (name) => calls.push(`event:${name}`),
    });
    return { system: new RuntimeScriptSystem(apiFactory), calls };
}

describe("RuntimeScriptSystem", () => {
    it("runs start, update, event and stop hooks in lifecycle order", () => {
        const { system, calls } = harness();
        system.add({ id: "player", source: `return {
            onStart(api) { api.logger.info("start"); api.emit("ready"); },
            onUpdate(api) { if (api.input.isDown("KeyW")) api.entity.setPosition("player", [0, 0, 1]); },
            onEvent(api, name) { api.emit(name); },
            onStop(api) { api.emit("stopped"); }
        };` });
        system.start();
        system.update(1 / 60);
        system.dispatch("door-open");
        system.stop();
        expect(calls).toEqual(["event:ready", "position", "event:door-open", "event:stopped"]);
    });

    it("clamps frame delta and rejects invalid deltas", () => {
        const { system } = harness();
        system.add({ id: "clock", source: `return { onUpdate(api) { globalThis.__winterDt = api.deltaTime; } };` });
        system.start();
        system.update(1);
        expect((globalThis as { __winterDt?: number }).__winterDt).toBe(0.1);
        expect(() => system.update(-1)).toThrow();
        delete (globalThis as { __winterDt?: number }).__winterDt;
    });

    it("isolates a failing script and records diagnostics", () => {
        const { system, calls } = harness();
        system.add({ id: "bad", source: `return { onUpdate() { throw new Error("script fault"); } };` });
        system.add({ id: "good", source: `return { onUpdate(api) { api.emit("still-running"); } };` });
        system.start();
        system.update(0.016);
        expect(calls).toContain("event:still-running");
        expect(system.getDiagnostics().some((d) => d.scriptId === "bad" && d.phase === "update")).toBe(true);
    });

    it("supports enable/disable, replace and remove", () => {
        const { system, calls } = harness();
        system.add({ id: "toggle", source: `return { onUpdate(api) { api.emit("tick"); }, onStop(api) { api.emit("stop"); } };` });
        system.start();
        system.setEnabled("toggle", false);
        system.update(0.01);
        expect(calls).toEqual(["event:stop"]);
        system.replace({ id: "toggle", source: `return { onUpdate(api) { api.emit("replacement"); } };` });
        system.start();
        system.update(0.01);
        expect(calls).toEqual(["event:stop", "event:replacement"]);
        expect(system.remove("toggle")).toBe(true);
        expect(system.remove("toggle")).toBe(false);
    });
});
