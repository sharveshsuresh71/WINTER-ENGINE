export type Vec2 = {
    x: number;
    y: number;
};
export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export type Bounds2 = {
    min: Vec2;
    max: Vec2;
};
export interface Camera2DOptions {
    smoothing?: number;
    deadZone?: Vec2;
    limits?: Bounds2;
    offset?: Vec2;
}
export declare class PhantomCamera2D {
    position: Vec2;
    zoom: number;
    enabled: boolean;
    priority: number;
    readonly smoothing: number;
    readonly deadZone: Vec2;
    readonly limits?: Bounds2;
    readonly offset: Vec2;
    constructor(options?: Camera2DOptions);
    update(target: Vec2, dt: number): Vec2;
}
export declare class PhantomCamera3D {
    position: Vec3;
    enabled: boolean;
    priority: number;
    smoothing: number;
    update(target: Vec3, dt: number): Vec3;
}
export declare class CameraManager {
    private cameras;
    active?: PhantomCamera2D | PhantomCamera3D;
    add(camera: PhantomCamera2D | PhantomCamera3D): void;
    remove(camera: PhantomCamera2D | PhantomCamera3D): void;
    select(): PhantomCamera2D | PhantomCamera3D;
}
