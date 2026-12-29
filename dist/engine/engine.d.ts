import { World } from "../core/ecs.js";
import { type Scene } from "../core/scene.js";
import { type World3D } from "../physics/world3d.js";
export type EngineState = "created" | "running" | "stopped" | "error" | "destroyed";
export interface Disposable {
    dispose(): void;
}
export interface EngineOptions {
    /** true for default physics, or { gravity } to configure it. Omit for no physics world. */
    physics?: boolean | {
        gravity?: [number, number, number];
    };
    /** Fixed simulation step in seconds. Default 1/60. */
    fixedTimestep?: number;
    /** Longest wall-clock frame accepted, in seconds. Longer frames are clamped. Default 0.25. */
    maxFrame?: number;
    /** Called once when a hook throws. The engine stops before this is called. */
    onError?: (error: unknown) => void;
}
export interface WinterEngine {
    readonly state: EngineState;
    /** The error that moved the engine to the "error" state, if any. */
    readonly error: unknown;
    /** ECS world. null after destroy(). */
    readonly world: World | null;
    /** Physics world, or null when physics is off or after destroy(). */
    readonly physics: World3D | null;
    readonly fixedTimestep: number;
    /** Adds a fixed-update hook. Returns a function that removes it. */
    onFixedUpdate(hook: (dt: number) => void): () => void;
    /** Adds a render hook, called per frame with the interpolation factor and the frame time. */
    onRender(hook: (alpha: number, frameDt: number) => void): () => void;
    /** Registers a resource to be disposed by destroy(). Returns the same resource. */
    own<T extends Disposable>(resource: T): T;
    /** Replaces the entities in the world with the scene's entities. Validates before changing anything. */
    loadScene(scene: Scene): Map<number, number>;
    serializeScene(): Scene;
    /** Advances the engine by `elapsedSeconds` of wall-clock time. For hosts that drive their own frames. Not allowed while running. */
    tick(elapsedSeconds: number): void;
    /** Starts the animation-frame loop. Idempotent while running. */
    start(): void;
    /** Stops the animation-frame loop. Idempotent. */
    stop(): void;
    /** Stops the loop and disposes every owned resource. Idempotent. Throws AggregateError if any disposal failed. */
    destroy(): void;
}
export declare function createEngine(options?: EngineOptions): Promise<WinterEngine>;
