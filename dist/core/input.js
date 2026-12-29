export class InputState {
    constructor() {
        this.keys = new Set();
        this.buttons = new Set();
        this.axes = { lookX: 0, lookY: 0, moveX: 0, moveY: 0 };
        this.pressed = new Set();
        this.bindings = {
            forward: { keys: ["KeyW", "ArrowUp"], pad: { axis: "moveY", sign: -1 } },
            back: { keys: ["KeyS", "ArrowDown"], pad: { axis: "moveY", sign: 1 } },
            left: { keys: ["KeyA", "ArrowLeft"], pad: { axis: "moveX", sign: -1 } },
            right: { keys: ["KeyD", "ArrowRight"], pad: { axis: "moveX", sign: 1 } },
            jump: { keys: ["Space"], pad: { button: 0 } },
        };
    }
    keyDown(code) {
        if (!this.keys.has(code))
            this.pressed.add("key:" + code);
        this.keys.add(code);
    }
    keyUp(code) {
        this.keys.delete(code);
    }
    setGamepad(buttons, axes) {
        this.buttons = new Set(buttons.map((v, i) => (v ? i : -1)).filter(i => i >= 0));
        this.axes.moveX = axes[0] ?? 0;
        this.axes.moveY = axes[1] ?? 0;
        this.axes.lookX = axes[2] ?? 0;
        this.axes.lookY = axes[3] ?? 0;
    }
    addLook(dx, dy) {
        this.axes.lookX += dx;
        this.axes.lookY += dy;
    }
    down(action) {
        const b = this.bindings[action];
        if (!b)
            throw new Error(`Unknown action "${action}"`);
        if (b.keys?.some(k => this.keys.has(k)))
            return true;
        if (b.pad?.button !== undefined && this.buttons.has(b.pad.button))
            return true;
        if (b.pad?.axis) {
            const v = this.axes[b.pad.axis] * (b.pad.sign ?? 1);
            if (v > 0.25)
                return true;
        }
        return false;
    }
    /** Analogue move vector in [-1,1]^2, keyboard or stick. */
    move() {
        let x = 0, y = 0;
        const k = (action) => this.bindings[action].keys.some(c => this.keys.has(c));
        if (k("left"))
            x -= 1;
        if (k("right"))
            x += 1;
        if (k("forward"))
            y -= 1;
        if (k("back"))
            y += 1;
        if (x === 0 && y === 0) {
            x = this.axes.moveX;
            y = this.axes.moveY;
        }
        const len = Math.hypot(x, y);
        return len > 1 ? [x / len, y / len] : [x, y];
    }
    justPressed(action) {
        return this.pressed.has("key:" + this.bindings[action]?.keys?.[0]) || (this.down(action) && this.pressed.has("action:" + action));
    }
    endTick() {
        this.pressed.clear();
        this.axes.lookX = 0;
        this.axes.lookY = 0;
    }
}
