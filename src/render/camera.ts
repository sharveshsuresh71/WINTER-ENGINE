import { Mat4, Vec3, perspective, lookAt, multiply, identity } from "./math.js";

export interface Plane { n: Vec3; d: number } // points p with n·p + d >= 0 are inside

export class PerspectiveCamera {
  position: Vec3 = [0, 2, 6];
  target: Vec3 = [0, 0, 0];
  up: Vec3 = [0, 1, 0];
  fovy = Math.PI / 3;
  near = 0.1;
  far = 200;
  aspect = 1;
  view: Mat4 = identity();
  projection: Mat4 = identity();
  viewProjection: Mat4 = identity();
  planes: Plane[] = [];

  // Recomputes matrices and frustum. Call once per frame after moving the camera.
  update(): void {
    this.view = lookAt(this.position, this.target, this.up);
    this.projection = perspective(this.fovy, this.aspect, this.near, this.far);
    this.viewProjection = multiply(this.projection, this.view);
    this.planes = extractFrustumPlanes(this.viewProjection);
  }
}

// Gribb/Hartmann plane extraction from a column-major view-projection matrix.
export function extractFrustumPlanes(m: Mat4): Plane[] {
  const row = (i: number): [number, number, number, number] => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const make = (a: number[]): Plane => {
    const len = Math.hypot(a[0], a[1], a[2]) || 1;
    return { n: [a[0] / len, a[1] / len, a[2] / len], d: a[3] / len };
  };
  const add = (a: number[], b: number[], s = 1) => a.map((v, i) => v + s * b[i]);
  return [
    make(add(r3, r0)), make(add(r3, r0, -1)),   // left, right
    make(add(r3, r1)), make(add(r3, r1, -1)),   // bottom, top
    make(add(r3, r2)), make(add(r3, r2, -1)),   // near, far
  ];
}

// True if the axis-aligned box [min, max] is at least partly inside the frustum.
export function aabbInFrustum(planes: Plane[], min: Vec3, max: Vec3): boolean {
  for (const { n, d } of planes) {
    // Choose the box corner furthest along the plane normal.
    const px = n[0] >= 0 ? max[0] : min[0];
    const py = n[1] >= 0 ? max[1] : min[1];
    const pz = n[2] >= 0 ? max[2] : min[2];
    if (n[0] * px + n[1] * py + n[2] * pz + d < 0) return false;
  }
  return true;
}
