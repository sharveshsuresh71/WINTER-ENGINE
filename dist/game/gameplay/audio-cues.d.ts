export interface SoundSink {
    play(id: string, options?: {
        volume?: number;
        rate?: number;
    }): unknown;
}
export type GameplayEvent = {
    type: 'footstep';
    surface?: string;
} | {
    type: 'jump';
} | {
    type: 'land';
    impact: number;
} | {
    type: 'swing';
} | {
    type: 'hit';
    heavy?: boolean;
} | {
    type: 'death';
};
export interface AudioCueConfig {
    /** Event type (or 'footstep:<surface>') to sound id. Unmapped events are silent. */
    sounds: Partial<Record<string, string>>;
    /** Footsteps closer than this many seconds are dropped. */
    footstepInterval?: number;
    /** Pitch variation applied to footsteps and hits, as a fraction (0.1 = +/-10%). */
    pitchVariation?: number;
}
/** Random source injected for tests. Must return values in [0, 1). */
export type Random = () => number;
export declare class AudioCueRouter {
    private readonly sink;
    private readonly config;
    private readonly random;
    private sinceFootstep;
    constructor(sink: SoundSink, config: AudioCueConfig, random?: Random);
    /** Advance time so footstep spacing is measured in game time. */
    tick(dt: number): void;
    /** Returns true if a sound was played. */
    handle(event: GameplayEvent): boolean;
}
