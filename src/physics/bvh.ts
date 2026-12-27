// Triangle BVH with closest-hit ray queries. Original implementation of the standard
// median-split BVH with slab AABB tests and Moller-Trumbore triangle intersection.
// Not a port of three-mesh-bvh.
export interface BVHHit { t: number; triangle: number; }

interface Node {
  min: [number, number, number];
  max: [number, number, number];
  left: number; // child node index, or -1 for leaf
  right: number;
  start: number; // leaf: first index into order[]
  count: number; // leaf: triangle count
}

export class TriangleBVH {
  private readonly nodes: Node[] = [];
  private readonly order: Uint32Array;
  private readonly centroids: Float64Array;

  constructor(private readonly positions: Float32Array, private readonly indices: Uint32Array, private readonly leafSize = 4) {
    if (indices.length % 3 !== 0) throw new Error("TriangleBVH: index count must be a multiple of 3");
    const triCount = indices.length / 3;
    this.order = new Uint32Array(triCount);
    for (let i = 0; i < triCount; i++) this.order[i] = i;
    this.centroids = new Float64Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let v = 0; v < 3; v++) s += positions[indices[t * 3 + v] * 3 + k];
        this.centroids[t * 3 + k] = s / 3;
      }
    }
    if (triCount > 0) this.build(0, triCount);
  }

  get triangleCount(): number { return this.indices.length / 3; }

  /** Unit normal of triangle `t` (counter-clockwise winding gives the front face). */
  triangleNormal(t: number): [number, number, number] {
    if (!Number.isInteger(t) || t < 0 || t >= this.triangleCount) throw new RangeError("triangle index out of range");
    const p = (v: number) => [this.positions[this.indices[t * 3 + v] * 3], this.positions[this.indices[t * 3 + v] * 3 + 1], this.positions[this.indices[t * 3 + v] * 3 + 2]];
    const a = p(0), b = p(1), c = p(2);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / len, n[1] / len, n[2] / len];
  }
  get nodeCount(): number { return this.nodes.length; }

  private build(start: number, count: number): number {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < start + count; i++) {
      const t = this.order[i];
      for (let v = 0; v < 3; v++) {
        const vi = this.indices[t * 3 + v] * 3;
        for (let k = 0; k < 3; k++) {
          const p = this.positions[vi + k];
          if (p < min[k]) min[k] = p;
          if (p > max[k]) max[k] = p;
        }
      }
    }
    const index = this.nodes.length;
    this.nodes.push({ min, max, left: -1, right: -1, start, count });
    if (count <= this.leafSize) return index;

    const ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const slice = this.order.subarray(start, start + count);
    slice.sort((a, b) => this.centroids[a * 3 + axis] - this.centroids[b * 3 + axis]);
    const half = count >> 1;
    const left = this.build(start, half);
    const right = this.build(start + half, count - half);
    const node = this.nodes[index];
    node.left = left;
    node.right = right;
    node.count = 0;
    return index;
  }

  /** Closest hit along the ray origin + t*dir for 0 <= t <= maxT, or null. dir need not be normalised. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT = Infinity): BVHHit | null {
    if (this.nodes.length === 0) return null;
    const inv = [1 / dx, 1 / dy, 1 / dz];
    const o = [ox, oy, oz];
    const d = [dx, dy, dz];
    let best: BVHHit | null = null;
    let bestT = maxT;
    const stack: number[] = [0];
    while (stack.length) {
      const n = this.nodes[stack.pop()!];
      if (!this.hitBox(n, o, inv, bestT)) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.start + n.count; i++) {
          const tri = this.order[i];
          const t = this.hitTriangle(tri, o, d, bestT);
          if (t !== null && t < bestT) {
            bestT = t;
            best = { t, triangle: tri };
          }
        }
      } else {
        stack.push(n.left, n.right);
      }
    }
    return best;
  }

  private hitBox(n: Node, o: number[], inv: number[], tMax: number): boolean {
    let t0 = 0, t1 = tMax;
    for (let k = 0; k < 3; k++) {
      let a = (n.min[k] - o[k]) * inv[k];
      let b = (n.max[k] - o[k]) * inv[k];
      if (a > b) [a, b] = [b, a];
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return false;
    }
    return true;
  }

  private hitTriangle(tri: number, o: number[], d: number[], tMax: number): number | null {
    const P = (v: number) => this.indices[tri * 3 + v] * 3;
    const a = P(0), b = P(1), c = P(2);
    const P_ = this.positions;
    const e1 = [P_[b] - P_[a], P_[b + 1] - P_[a + 1], P_[b + 2] - P_[a + 2]];
    const e2 = [P_[c] - P_[a], P_[c + 1] - P_[a + 1], P_[c + 2] - P_[a + 2]];
    const h = cross(d, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-12) return null;
    const f = 1 / det;
    const s = [o[0] - P_[a], o[1] - P_[a + 1], o[2] - P_[a + 2]];
    const u = f * dot(s, h);
    if (u < 0 || u > 1) return null;
    const q = cross(s, e1);
    const v = f * dot(d, q);
    if (v < 0 || u + v > 1) return null;
    const t = f * dot(e2, q);
    return t >= 0 && t <= tMax ? t : null;
  }
}

function dot(a: number[], b: number[]): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
