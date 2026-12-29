export class FixedLoop {
    constructor({ step = 1 / 60, maxFrame = 0.25, update, render, now = () => performance.now() / 1000 }) {
        this.acc = 0;
        this.last = null;
        this.ticks = 0;
        this.step = step;
        this.maxFrame = maxFrame;
        this.update = update;
        this.render = render;
        this.now = now;
    }
    /** Advance by wall-clock time `elapsed` (seconds). Returns number of fixed steps run. */
    frame(elapsed) {
        this.acc += Math.min(Math.max(elapsed, 0), this.maxFrame);
        let n = 0;
        while (this.acc >= this.step) {
            this.update(this.step);
            this.acc -= this.step;
            this.ticks++;
            n++;
        }
        this.render?.(this.acc / this.step);
        return n;
    }
    start() {
        const tick = () => {
            const t = this.now();
            const elapsed = this.last === null ? 0 : t - this.last;
            this.last = t;
            this.frame(elapsed);
            this.raf = globalThis.requestAnimationFrame(tick);
        };
        this.raf = globalThis.requestAnimationFrame(tick);
    }
    stop() {
        globalThis.cancelAnimationFrame?.(this.raf);
    }
}
