/** Fixed-step deterministic particle simulation. Pass `particles` to Renderer.drawParticles for GPU point-sprite rendering. */
export class ParticleEmitter {
    constructor(options) {
        this.options = options;
        this.particles = [];
        this.accumulator = 0;
        if (options.rate < 0 || options.lifetime[0] <= 0 || options.lifetime[1] < options.lifetime[0])
            throw new RangeError('Invalid particle emitter settings');
        this.seed = options.seed ?? 1;
        this.gravity = options.gravity ?? [0, -9.81, 0];
    }
    random() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }
    burst(count, origin = [0, 0, 0]) { if (!Number.isInteger(count) || count < 0)
        throw new RangeError('burst count must be a non-negative integer'); for (let i = 0; i < count && this.particles.length < (this.options.maxParticles ?? 1000); i++) {
        const life = this.options.lifetime[0] + this.random() * (this.options.lifetime[1] - this.options.lifetime[0]), speed = this.options.speed[0] + this.random() * (this.options.speed[1] - this.options.speed[0]), a = this.random() * Math.PI * 2, z = this.random() * 2 - 1, h = Math.sqrt(1 - z * z);
        this.particles.push({ position: [...origin], velocity: [Math.cos(a) * h * speed, z * speed, Math.sin(a) * h * speed], age: 0, lifetime: life, size: 0.5 + this.random() * 0.5 });
    } }
    update(dt, origin = [0, 0, 0]) { const step = Math.max(0, Math.min(dt, 0.25)); this.accumulator += step * this.options.rate; const count = Math.floor(this.accumulator); this.accumulator -= count; this.burst(count, origin); for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.age += step;
        if (p.age >= p.lifetime) {
            this.particles.splice(i, 1);
            continue;
        }
        for (let k = 0; k < 3; k++) {
            p.velocity[k] += this.gravity[k] * step;
            p.position[k] += p.velocity[k] * step;
        }
    } }
    clear() { this.particles.length = 0; this.accumulator = 0; }
}
