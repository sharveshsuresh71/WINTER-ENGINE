import type { PerspectiveCamera } from "../render/camera.js";
import type { MeshData } from "../render/geometry.js";
import { HeightField } from "./terrain3d/index.js";
import { GrassInstance } from "./godot-grass/index.js";
import { CameraManager, Vec3 as PVec3 } from "./phantom-camera/index.js";
export declare function applyPhantomCamera(manager: CameraManager, camera: PerspectiveCamera, target: PVec3, dt: number, lookAt?: PVec3): boolean;
export declare function heightFieldToMesh(field: HeightField): MeshData;
export declare function grassOnHeightField(field: HeightField, options: {
    count: number;
    seed?: number;
    maxSlopeDegrees?: number;
    minScale?: number;
    maxScale?: number;
}): GrassInstance[];
