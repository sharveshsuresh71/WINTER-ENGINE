export type Mat4 = Float32Array;
export type Vec3 = [number, number, number];
export declare function identity(): Mat4;
/** a * b (column-major). */
export declare function multiply(a: Mat4, b: Mat4): Mat4;
/** WebGL perspective projection, depth range -1..1. */
export declare function perspective(fovyRadians: number, aspect: number, near: number, far: number): Mat4;
/** WebGL orthographic projection, depth range -1..1 (used for directional shadow maps). */
export declare function orthographic(left: number, right: number, bottom: number, top: number, near: number, far: number): Mat4;
export declare function normalize(v: Vec3): Vec3;
/** View matrix looking from `eye` at `target`. */
export declare function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4;
/** Model matrix from translation, Y rotation (radians) and uniform scale. */
export declare function modelMatrix(position: Vec3, rotationY: number, scale: number): Mat4;
/** Transforms a point by a matrix and returns the 3D result (w divide included). */
export declare function transformPoint(m: Mat4, p: Vec3): Vec3;
