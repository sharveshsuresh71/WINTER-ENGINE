// Column-major 4x4 matrix and vector helpers. The math is gl-matrix (MIT, vendored in
// src/vendor/gl-matrix, version 3.4.4). This module keeps the engine's original function names
// and signatures, so existing callers do not change.
import { mat4, quat, vec3 } from "../vendor/gl-matrix/esm/index.js";
export function identity() {
    return mat4.create();
}
/** a * b (column-major). */
export function multiply(a, b) {
    return mat4.multiply(mat4.create(), a, b);
}
/** WebGL perspective projection, depth range -1..1. */
export function perspective(fovyRadians, aspect, near, far) {
    return mat4.perspective(mat4.create(), fovyRadians, aspect, near, far);
}
/** WebGL orthographic projection, depth range -1..1 (used for directional shadow maps). */
export function orthographic(left, right, bottom, top, near, far) {
    return mat4.ortho(mat4.create(), left, right, bottom, top, near, far);
}
export function normalize(v) {
    const out = vec3.normalize(vec3.create(), v);
    return [out[0], out[1], out[2]];
}
/** View matrix looking from `eye` at `target`. */
export function lookAt(eye, target, up) {
    return mat4.lookAt(mat4.create(), eye, target, up);
}
/** Model matrix from translation, Y rotation (radians) and uniform scale. */
export function modelMatrix(position, rotationY, scale) {
    const q = quat.setAxisAngle(quat.create(), [0, 1, 0], rotationY);
    return mat4.fromRotationTranslationScale(mat4.create(), q, position, [scale, scale, scale]);
}
/** Transforms a point by a matrix and returns the 3D result (w divide included). */
export function transformPoint(m, p) {
    const out = vec3.transformMat4(vec3.create(), p, m);
    return [out[0], out[1], out[2]];
}
