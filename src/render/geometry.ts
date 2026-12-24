// Procedural meshes as plain typed arrays. No GL calls here.
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** Optional tangent frame (xyz tangent, w handedness). */
  tangents?: Float32Array;
  /** Optional four-joint indices and normalized weights for GPU skinning. */
  joints?: Uint16Array;
  weights?: Float32Array;
  /** 16-bit when every index fits, otherwise 32-bit (WebGL 2 supports both). */
  indices: Uint16Array | Uint32Array;
}

// Axis-aligned box centred on the origin with the given full size.
export function boxGeometry(sx: number, sy: number, sz: number): MeshData {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const faces: [number[], number[], number[][]][] = [
    [[1, 0, 0], [0, 1, 0], [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]]],
    [[-1, 0, 0], [0, 1, 0], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]]],
    [[0, 1, 0], [0, 0, -1], [[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]]],
    [[0, -1, 0], [0, 0, 1], [[-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, -hz]]],
    [[0, 0, 1], [0, 1, 0], [[-hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz], [hx, -hy, hz]]],
    [[0, 0, -1], [0, 1, 0], [[hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, -hz]]],
  ];
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const uvQuad = [[0, 0], [1, 0], [1, 1], [0, 1]];
  faces.forEach(([n, _tangent, corners]) => {
    const base = positions.length / 3;
    corners.forEach((p, i) => {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
      uvs.push(uvQuad[i][0], uvQuad[i][1]);
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

// Flat square on the XZ plane, facing +Y, centred on the origin.
export function planeGeometry(size: number): MeshData {
  const h = size / 2;
  return {
    positions: new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
  };
}
