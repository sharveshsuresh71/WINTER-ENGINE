import type { Vec3, Quat, World3D } from '../../physics/world3d.js';
/**
 * Play mode, shared by the engine and the desktop editor.
 *
 * A PlaySession takes resolved scene entities (world-space pose plus physics components), builds
 * the Jolt world through an injected factory, and each step() advances physics and reports the
 * simulated pose of every moving entity. The editor reads `overrides` to draw the simulation and
 * calls stop() to tear the world down. The session holds no scene data of its own, so restoring
 * the pre-Play scene stays the caller's job.
 */
export interface PlayBodySpec {
    motion: 'dynamic' | 'kinematic' | 'static';
    shape: 'box' | 'sphere' | 'capsule';
    halfExtents?: Vec3;
    radius?: number;
    halfHeight?: number;
    mass?: number;
}
export interface PlayCharacterSpec {
    radius: number;
    halfHeight: number;
    moveSpeed: number;
    jumpSpeed: number;
}
export interface PlayEntity {
    id: string;
    name: string;
    hasParent: boolean;
    body?: PlayBodySpec;
    character?: PlayCharacterSpec;
    position: Vec3;
    rotation: Quat;
    scale: Vec3;
}
export interface PlayPose {
    position: Vec3;
    rotation: Quat;
    scale: Vec3;
}
export interface PlayInput {
    /** World-space horizontal direction [x, z]. Normalised by the controller; zero means stand still. */
    direction?: [number, number];
    /** Request a jump this step. Ignored unless the character is grounded. */
    jump?: boolean;
}
export type WorldFactory = (options: {
    gravity: Vec3;
}) => Promise<World3D>;
export interface PlayStartOptions {
    createWorld: WorldFactory;
    gravity?: Vec3;
}
export declare const MAX_STEP_SECONDS = 0.05;
/**
 * Converts keyboard axes into a world-space direction for a camera at `yaw`. `forward` and
 * `right` are -1, 0 or 1. Forward points away from the camera and right is to its right.
 */
export declare function cameraRelativeDirection(forward: number, right: number, yaw: number): [number, number];
export declare class PlaySession {
    private worldRef;
    private bodies;
    private scales;
    private motions;
    private controller;
    private characterId;
    private moveSpeed;
    private _grounded;
    private _overrides;
    private heading;
    private constructor();
    /** Builds the world and every entity's physics components. On failure the world is destroyed. */
    static start(entities: PlayEntity[], options: PlayStartOptions): Promise<PlaySession>;
    private addEntity;
    get active(): boolean;
    get grounded(): boolean;
    get world(): World3D | null;
    get characterEntityId(): string | null;
    /** Simulated poses for this frame, keyed by entity id. Static bodies are not included. */
    get overrides(): ReadonlyMap<string, PlayPose>;
    get bodyCount(): number;
    /** Advances the simulation by `dt` seconds (clamped to MAX_STEP_SECONDS). */
    step(dt: number, input?: PlayInput): void;
    /** Requests a jump outside step(), for input that arrives between frames. */
    jump(): boolean;
    /** Destroys the world and clears all state. Safe to call more than once. */
    stop(): void;
}
