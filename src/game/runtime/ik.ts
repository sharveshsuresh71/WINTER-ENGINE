// Inverse kinematics helpers: analytic two-bone IK (law of cosines, with a pole vector for the bend
// direction) and an aim/look-at rotation. Pure math on [x, y, z] vectors and [x, y, z, w] quaternions,
// so they can be tested without a renderer and used on joints from the pose pipeline.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

const EPS = 1e-9;

export function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function scale(a: Vec3, s: number): Vec3 { return [a[0] * s, a[1] * s, a[2] * s]; }
export function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export function length(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }
export function distance(a: Vec3, b: Vec3): number { return length(sub(a, b)); }
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  if (l < EPS) throw new RangeError("cannot normalize a zero-length vector");
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatConjugate(q: Quat): Quat { return [-q[0], -q[1], -q[2], q[3]]; }
export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l < EPS) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
/** Rotates vector v by unit quaternion q. */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

export interface TwoBoneSolution {
  /** New mid-joint position. The root never moves. */
  mid: Vec3;
  /** New end-joint position. Equals target when reachable, otherwise the closest reachable point. */
  end: Vec3;
  /** True when the target was inside the reachable annulus. */
  reachable: boolean;
  /** Distance from root to the requested target. */
  targetDistance: number;
  /** Bone lengths read from the input positions. */
  upperLength: number;
  lowerLength: number;
}

/**
 * Analytic two-bone IK. `root` and both bone lengths are fixed; the mid joint bends toward `pole`
 * and the end joint reaches for `target`. Targets outside the reach are clamped (fully extended or
 * folded), reported as reachable: false. The returned end never leaves the circle around root.
 */
export function solveTwoBoneIK(root: Vec3, mid: Vec3, end: Vec3, target: Vec3, pole: Vec3): TwoBoneSolution {
  const upperLength = distance(root, mid);
  const lowerLength = distance(mid, end);
  if (upperLength < 1e-6 || lowerLength < 1e-6) throw new RangeError("two-bone IK needs two bones of non-zero length");
  const toTarget = sub(target, root);
  const targetDistance = length(toTarget);
  const minReach = Math.abs(upperLength - lowerLength) + 1e-4;
  const maxReach = upperLength + lowerLength - 1e-4;
  const d = Math.min(maxReach, Math.max(minReach, targetDistance));
  const reachable = targetDistance >= minReach && targetDistance <= maxReach;

  // Direction toward the target. A target exactly on the root has no direction: keep the current one.
  let dir: Vec3;
  if (targetDistance > 1e-6) dir = scale(toTarget, 1 / targetDistance);
  else dir = normalize(sub(mid, root));

  // Bend direction: the component of the pole vector perpendicular to the root-to-target line.
  const poleVec = sub(pole, root);
  let bend = sub(poleVec, scale(dir, dot(poleVec, dir)));
  if (length(bend) < 1e-6) {
    // Degenerate pole (on the line): pick any stable perpendicular axis.
    const fallback: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    bend = cross(dir, fallback);
    if (length(bend) < 1e-6) bend = cross(dir, [0, 0, 1]);
  }
  bend = normalize(bend);

  const cosA = Math.max(-1, Math.min(1, (upperLength * upperLength + d * d - lowerLength * lowerLength) / (2 * upperLength * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const newMid = add(root, add(scale(dir, upperLength * cosA), scale(bend, upperLength * sinA)));
  const newEnd = add(root, scale(dir, d));
  return { mid: newMid, end: newEnd, reachable, targetDistance, upperLength, lowerLength };
}

/**
 * Quaternion for a rotation whose local +Z axis points along `direction` and whose local +Y stays as
 * close to `up` as possible. This is the usual convention for bone forward axes in glTF rigs; pass a
 * pre-rotation if the bone's local forward differs.
 */
export function aimRotation(direction: Vec3, up: Vec3 = [0, 1, 0]): Quat {
  const z = normalize(direction);
  let x = cross(up, z);
  if (length(x) < 1e-6) {
    // Direction parallel to up: pick another reference.
    const alt: Vec3 = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    x = cross(alt, z);
  }
  x = normalize(x);
  const y = cross(z, x);
  // Rotation matrix with columns x, y, z, converted to a quaternion.
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return quatNormalize(q);
}

/** Rotation that turns unit direction `from` onto unit direction `to` along the shortest arc. */
export function quatFromTo(from: Vec3, to: Vec3): Quat {
  const a = normalize(from), b = normalize(to);
  const d = dot(a, b);
  if (d > 1 - 1e-9) return [0, 0, 0, 1];
  if (d < -1 + 1e-9) {
    // Opposite vectors: rotate 180 degrees about any axis perpendicular to a.
    const axis = normalize(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b);
  return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

/** Shortest-arc rotation that aims `from` at `to`; multiply with the current bone rotation for look-at. */
export function lookAtDelta(from: Vec3, to: Vec3): Quat {
  return quatFromTo(from, to);
}
