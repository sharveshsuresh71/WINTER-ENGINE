import { ParticleEmitter } from '../runtime/particles.js';
/** Effekseer backend: effects are loaded once from URLs, then played by name. */
export class EffekseerBackend {
    constructor(context, urls, scale = 1) {
        this.context = context;
        this.name = 'effekseer';
        this.effects = new Map();
        for (const [name, url] of Object.entries(urls)) {
            this.effects.set(name, context.loadEffect(url, scale, undefined, (e) => {
                throw new Error(`cannot load Effekseer effect "${name}" from ${url}: ${String(e)}`);
            }));
        }
    }
    play(effectName, position) {
        const effect = this.effects.get(effectName);
        if (!effect)
            throw new Error(`unknown Effekseer effect: ${effectName}`);
        this.context.play(effect, position[0], position[1], position[2]);
    }
    update() { this.context.update(); this.context.draw(); }
    dispose() { this.effects.clear(); }
}
/** Fallback backend: WINTER's CPU particle emitter, one emitter per named effect. */
export class ParticleBackend {
    constructor(presets) {
        this.name = 'particles';
        this.emitters = new Map();
        for (const [name, opts] of Object.entries(presets))
            this.emitters.set(name, new ParticleEmitter({ ...opts }));
    }
    play(effectName, position) {
        const emitter = this.emitters.get(effectName);
        if (!emitter)
            throw new Error(`unknown effect: ${effectName}`);
        emitter.burst(1, position);
    }
    update(dt) {
        for (const e of this.emitters.values())
            e.update(dt);
    }
    get activeParticles() {
        let n = 0;
        for (const e of this.emitters.values())
            n += e.particles.length;
        return n;
    }
    /** Streams all active effect particles to WINTER's WebGL2 renderer. Call after beginFrame. */
    render(renderer) {
        let calls = 0;
        for (const emitter of this.emitters.values())
            calls += renderer.drawParticles(emitter.particles);
        return calls;
    }
    /** Read-only snapshots used by editor preview and export validation. */
    snapshot() {
        return Object.fromEntries([...this.emitters].map(([name, emitter]) => [name, emitter.particles.map(p => ({ ...p, position: [...p.position], velocity: [...p.velocity] }))]));
    }
    dispose() { this.emitters.clear(); }
}
/**
 * Picks the default effect backend. Effekseer is used when a runtime context is supplied.
 * Otherwise particles run, and `fallbackReason` says why, so the choice is never silent.
 */
export function chooseEffectBackend(options) {
    if (options.effekseer) {
        try {
            return { backend: new EffekseerBackend(options.effekseer.context, options.effekseer.urls, options.effekseer.scale ?? 1) };
        }
        catch (err) {
            return { backend: new ParticleBackend(options.particlePresets), fallbackReason: `Effekseer failed: ${err.message}` };
        }
    }
    return { backend: new ParticleBackend(options.particlePresets), fallbackReason: 'Effekseer runtime not provided' };
}
