/** Minimal Web Audio asset/voice manager. Create only in a browser after a user gesture. */
export declare class AudioEngine {
    private context;
    private buffers;
    private voices;
    private master;
    constructor(context?: AudioContext);
    load(id: string, data: ArrayBuffer): Promise<AudioBuffer>;
    play(id: string, options?: {
        volume?: number;
        loop?: boolean;
        rate?: number;
    }): AudioBufferSourceNode;
    stopAll(): void;
    setVolume(value: number): void;
    resume(): Promise<void>;
    dispose(): void;
}
