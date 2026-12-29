import { Mat4, Vec3 } from "./math.js";
export interface Plane {
    n: Vec3;
    d: number;
}
export declare class PerspectiveCamera {
    position: Vec3;
    target: Vec3;
    up: Vec3;
    fovy: number;
    near: number;
    far: number;
    aspect: number;
    view: Mat4;
    projection: Mat4;
    viewProjection: Mat4;
    planes: Plane[];
    update(): void;
}
export declare function extractFrustumPlanes(m: Mat4): Plane[];
export declare function aabbInFrustum(planes: Plane[], min: Vec3, max: Vec3): boolean;
