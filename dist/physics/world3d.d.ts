export declare const LAYER_STATIC = 0;
export declare const LAYER_MOVING = 1;
export declare const LAYER_CHARACTER = 2;
export declare const LAYER_GHOST = 3;
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Handle = number;
export type Motion = "dynamic" | "kinematic" | "static";
export type ShapeDesc = {
    shape: "box";
    halfExtents: Vec3;
} | {
    shape: "sphere";
    radius: number;
} | {
    shape: "capsule";
    halfHeight: number;
    radius: number;
};
export type BodyDesc = ShapeDesc & {
    motion?: Motion;
    dynamic?: boolean;
    position?: Vec3;
    rotation?: Quat;
    friction?: number;
    restitution?: number;
    mass?: number;
    /** Characters walk through this body; other rigid bodies still collide with it. */
    passThroughCharacters?: boolean;
};
export interface HeightFieldDesc {
    heights: ArrayLike<number>;
    sampleCount: number;
    cellSize?: number;
    position?: Vec3;
}
export interface RayHit {
    handle: Handle | undefined;
    distance: number;
    point: Vec3;
}
/** A rigid-body contact. `a` and `b` are body handles; undefined for a body this world does not own. */
export interface ContactEvent {
    type: "contactAdded";
    a: Handle | undefined;
    b: Handle | undefined;
}
export interface CharacterControllerOptions {
    position?: Vec3;
    rotation?: Quat;
    radius?: number;
    halfHeight?: number;
    mass?: number;
    maxSlopeDegrees?: number;
    stepHeight?: number;
    snapDistance?: number;
    jumpSpeed?: number;
    gravity?: Vec3;
}
export interface CharacterController {
    readonly handle: Handle;
    /** Horizontal move direction [x, z] (normalised internally) at `speed` m/s. Vertical velocity is kept. */
    move(direction: [number, number], speed: number): void;
    /** Jump if grounded. Returns true when a jump started. */
    jump(): boolean;
    setVelocity(v: Vec3): void;
    getVelocity(): Vec3;
    setGravity(g: Vec3): void;
    setGroundSnap(distance: number): void;
    isGrounded(): boolean;
    getPosition(): Vec3;
    setPosition(p: Vec3): void;
    getRotation(): Quat;
    setRotation(q: Quat): void;
    setEnabled(enabled: boolean): void;
    isEnabled(): boolean;
    isDisposed(): boolean;
    dispose(): void;
}
export type CharacterOptions = CharacterControllerOptions;
export interface MoveOptions {
    direction?: [number, number];
    speed?: number;
    jump?: boolean;
}
export interface CharacterState {
    position: Vec3;
    velocity: Vec3;
    feetY: number;
    grounded: boolean;
}
export interface WorldMemoryStats {
    /** Size of the WASM heap in bytes. It only grows; use it to watch for leaks over many cycles. */
    wasmHeapBytes: number;
    bodies: number;
    controllers: number;
}
export interface World3D {
    readonly fixedTimestep: number;
    addBody(desc: BodyDesc): Handle;
    removeBody(handle: Handle): void;
    getPose(handle: Handle): {
        position: Vec3;
        rotation: Quat;
    };
    setPose(handle: Handle, position: Vec3, rotation?: Quat): void;
    setLinearVelocity(handle: Handle, v: Vec3): void;
    raycast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null;
    /** Advances by `dt` seconds in fixed steps. Returns the number of fixed steps run. */
    step(dt: number, substeps?: number): number;
    drainEvents(): ContactEvent[];
    destroy(): void;
    /** Rigid bodies plus character controllers. */
    bodyCount(): number;
    memoryStats(): WorldMemoryStats;
    createCharacterController(opts?: CharacterControllerOptions): CharacterController;
    addCharacter(opts?: CharacterControllerOptions): Handle;
    moveCharacter(handle: Handle, opts?: MoveOptions): void;
    characterState(handle: Handle): CharacterState;
    addHeightField(desc: HeightFieldDesc): Handle;
}
export declare function createWorld3D({ gravity, maxBodies, fixedTimestep, }?: {
    gravity?: Vec3 | undefined;
    maxBodies?: number | undefined;
    fixedTimestep?: number | undefined;
}): Promise<World3D>;
