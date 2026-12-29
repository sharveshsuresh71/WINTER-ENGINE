import { type ParticleEmitterOptions } from '../runtime/particles.js';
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
export declare class EffekseerBackend implements EffectBackend {
    private readonly context;
    private readonly urls;
    readonly name: "effekseer";
    private effects;
    constructor(context: EffekseerWebContext, urls: Record<string, string>, scale?: number);
    play(effectName: string, position: Vec3): void;
    update(): void;
    dispose(): void;
}
/** Fallback backend: WINTER's CPU particle emitter, one emitter per named effect. */
export declare class ParticleBackend implements EffectBackend {
    readonly name: "particles";
    private emitters;
    constructor(presets: Record<string, ParticleEmitterOptions>);
    play(effectName: string, position: Vec3): void;
    update(dt: number): void;
    get activeParticles(): number;
    dispose(): void;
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
export declare function chooseEffectBackend(options: {
    effekseer?: {
        context: EffekseerWebContext;
        urls: Record<string, string>;
        scale?: number;
    };
    particlePresets: Record<string, ParticleEmitterOptions>;
}): EffectBackendChoice;
