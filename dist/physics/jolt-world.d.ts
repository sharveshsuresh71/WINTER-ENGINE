export declare const LAYER_STATIC = 0;
export declare const LAYER_MOVING = 1;
export interface PhysicsWorldOptions {
    gravity?: [number, number, number];
    maxBodies?: number;
}
export interface SimpleBodyDesc {
    shape?: "box" | "sphere";
    size?: number[];
    position?: [number, number, number];
    dynamic?: boolean;
}
export declare function createPhysicsWorld({ gravity, maxBodies }?: PhysicsWorldOptions): Promise<{
    jolt: any;
    addBody: ({ shape, size, position, dynamic }: SimpleBodyDesc) => number;
    getPosition: (handle: number) => [number, number, number];
    setLinearVelocity: (handle: number, v: [number, number, number]) => void;
    step: (dt: number, substeps?: number) => void;
    destroy: () => void;
    bodyCount: () => number;
}>;
