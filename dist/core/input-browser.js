const DEFAULT_BOUND_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"];
function isFormField(target) {
    if (!target || !(target instanceof HTMLElement))
        return false;
    if (target.isContentEditable)
        return true;
    return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}
function applyDeadZone(v, dz) {
    if (!Number.isFinite(v) || Math.abs(v) < dz)
        return 0;
    // Rescale so the output still reaches +-1 just outside the dead zone.
    return Math.sign(v) * (Math.abs(v) - dz) / (1 - dz);
}
export function attachBrowserInput(state, opts = {}) {
    const target = opts.target ?? window;
    const sensitivity = opts.mouseSensitivity ?? 0.0025;
    const lookRequiresLock = opts.lookRequiresLock ?? true;
    const deadZone = opts.deadZone ?? 0.12;
    const boundKeys = new Set(opts.boundKeys ?? DEFAULT_BOUND_KEYS);
    const getGamepads = opts.getGamepads ?? (() => (typeof navigator !== "undefined" && navigator.getGamepads ? [...navigator.getGamepads()] : []));
    const canvas = opts.canvas;
    const disposers = [];
    const listen = (t, type, fn, options) => {
        t.addEventListener(type, fn, options);
        disposers.push(() => t.removeEventListener(type, fn, options));
    };
    listen(target, "keydown", (e) => {
        if (isFormField(e.target))
            return;
        if (boundKeys.has(e.code))
            e.preventDefault();
        if (e.repeat)
            return;
        state.keyDown(e.code);
    });
    listen(target, "keyup", (e) => {
        if (isFormField(e.target))
            return;
        if (boundKeys.has(e.code))
            e.preventDefault();
        state.keyUp(e.code);
    });
    // Focus leaves the page: the browser will not send the key-up events, so release everything now.
    listen(target, "blur", () => releaseAll());
    listen(typeof document !== "undefined" ? document : target, "visibilitychange", () => {
        if (typeof document !== "undefined" && document.hidden)
            releaseAll();
    });
    const lockedToCanvas = () => !!canvas && typeof document !== "undefined" && document.pointerLockElement === canvas;
    if (canvas) {
        listen(canvas, "click", () => {
            if (!lockedToCanvas() && typeof canvas.requestPointerLock === "function") {
                try {
                    canvas.requestPointerLock();
                }
                catch { /* the browser may refuse without a user gesture */ }
            }
        });
    }
    listen(target, "mousemove", (e) => {
        if (lookRequiresLock && !lockedToCanvas())
            return;
        state.addLook(e.movementX * sensitivity, e.movementY * sensitivity);
    });
    function releaseAll() {
        state.keys.clear();
        state.buttons.clear();
        state.axes.moveX = 0;
        state.axes.moveY = 0;
    }
    // Reads the first connected gamepad into InputState. Call once per frame, before game logic.
    function pollGamepads() {
        const pad = getGamepads().find((g) => !!g);
        if (!pad) {
            state.setGamepad([], []);
            return false;
        }
        const buttons = pad.buttons.map((b) => b.pressed);
        const axes = pad.axes.map((a) => applyDeadZone(a, deadZone));
        state.setGamepad(buttons, axes);
        return true;
    }
    return {
        pollGamepads,
        lockedToCanvas,
        detach() {
            for (const d of disposers.splice(0))
                d();
            releaseAll();
        },
    };
}
