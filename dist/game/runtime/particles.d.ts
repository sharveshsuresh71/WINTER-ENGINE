export interface Particle {
    position: [number, number, number];
    velocity: [number, number, number];
    age: number;
    lifetime: number;
    size: number;
}
export interface ParticleEmitterOptions {
    rate: number;
    lifetime: [number, number];
    speed: [number, number];
    gravity?: [number, number, number];
    maxParticles?: number;
    seed?: number;
}
/** Fixed-step friendly deterministic CPU particle emitter; caller supplies render instances. */
export declare class ParticleEmitter {
    readonly options: ParticleEmitterOptions;
    readonly particles: Particle[];
    private accumulator;
    private seed;
    private gravity;
    constructor(options: ParticleEmitterOptions);
    private random;
    update(dt: number, origin?: [number, number, number]): void;
    clear(): void;
}
