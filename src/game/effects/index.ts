import { ParticleEmitter, type ParticleEmitterOptions } from '../runtime/particles.js';
import type { Renderer } from '../../render/renderer.js';

export type Vec3 = [number, number, number];

/** A runtime that can play named effects. Effekseer is preferred; particles are the fallback. */
export interface EffectBackend {
  readonly name: 'effekseer' | 'particles';
  play(effectName: string, position: Vec3): void;
  update(dt: number): void;
  dispose(): void;
}

/**
 * Minimal surface of the official Effekseer web runtime (`effekseer.js`) that Winter needs.
 * Pass the context created by `effekseer.createContext()` after `effekseer.init(canvas)`.
 */
export interface EffekseerWebContext {
  loadEffect(url: string, scale: number, onload?: () => void, onerror?: (e: unknown) => void): unknown;
  play(effect: unknown, x: number, y: number, z: number): unknown;
  update(): void;
  draw(): void;
  setProjectionMatrix(m: Float32Array | number[]): void;
  setCameraMatrix(m: Float32Array | number[]): void;
  stop?(handle: unknown): void;
}

/** Effekseer backend: effects are loaded once from URLs, then played by name. */
export class EffekseerBackend implements EffectBackend {
  readonly name = 'effekseer' as const;
  private effects = new Map<string, unknown>();

  constructor(private readonly context: EffekseerWebContext, urls: Record<string, string>, scale = 1) {
    for (const [name, url] of Object.entries(urls)) {
      this.effects.set(name, context.loadEffect(url, scale, undefined, (e) => {
        throw new Error(`cannot load Effekseer effect "${name}" from ${url}: ${String(e)}`);
      }));
    }
  }

  play(effectName: string, position: Vec3): void {
    const effect = this.effects.get(effectName);
    if (!effect) throw new Error(`unknown Effekseer effect: ${effectName}`);
    this.context.play(effect, position[0], position[1], position[2]);
  }

  update(): void { this.context.update(); this.context.draw(); }

  dispose(): void { this.effects.clear(); }
}

/** Fallback backend: WINTER's CPU particle emitter, one emitter per named effect. */
export class ParticleBackend implements EffectBackend {
  readonly name = 'particles' as const;
  private emitters = new Map<string, ParticleEmitter>();

  constructor(presets: Record<string, ParticleEmitterOptions>) {
    for (const [name, opts] of Object.entries(presets)) this.emitters.set(name, new ParticleEmitter({ ...opts }));
  }

  play(effectName: string, position: Vec3): void {
    const emitter = this.emitters.get(effectName);
    if (!emitter) throw new Error(`unknown effect: ${effectName}`);
    emitter.burst(1, position);
  }

  update(dt: number): void {
    for (const e of this.emitters.values()) e.update(dt);
  }

  get activeParticles(): number {
    let n = 0;
    for (const e of this.emitters.values()) n += e.particles.length;
    return n;
  }

  /** Streams all active effect particles to WINTER's WebGL2 renderer. Call after beginFrame. */
  render(renderer: Pick<Renderer, 'drawParticles'>): number {
    let calls = 0;
    for (const emitter of this.emitters.values()) calls += renderer.drawParticles(emitter.particles);
    return calls;
  }

  /** Read-only snapshots used by editor preview and export validation. */
  snapshot(): Record<string, readonly import('../runtime/particles.js').Particle[]> {
    return Object.fromEntries([...this.emitters].map(([name, emitter]) => [name, emitter.particles.map(p => ({ ...p, position: [...p.position] as Vec3, velocity: [...p.velocity] as Vec3 }))]));
  }

  dispose(): void { this.emitters.clear(); }
}

export interface EffectBackendChoice {
  backend: EffectBackend;
  /** Set when Effekseer was preferred but not used; explains why the fallback is active. */
  fallbackReason?: string;
}

/**
 * Picks the default effect backend. Effekseer is used when a runtime context is supplied.
 * Otherwise particles run, and `fallbackReason` says why, so the choice is never silent.
 */
export function chooseEffectBackend(options: {
  effekseer?: { context: EffekseerWebContext; urls: Record<string, string>; scale?: number };
  particlePresets: Record<string, ParticleEmitterOptions>;
}): EffectBackendChoice {
  if (options.effekseer) {
    try {
      return { backend: new EffekseerBackend(options.effekseer.context, options.effekseer.urls, options.effekseer.scale ?? 1) };
    } catch (err) {
      return { backend: new ParticleBackend(options.particlePresets), fallbackReason: `Effekseer failed: ${(err as Error).message}` };
    }
  }
  return { backend: new ParticleBackend(options.particlePresets), fallbackReason: 'Effekseer runtime not provided' };
}
