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

/**
 * UV sphere centred on the origin. `segments` is the number of longitude slices (min 3); the
 * latitude count is half of that (min 2). Used for level-of-detail meshes, so fewer segments
 * means a visibly coarser silhouette.
 */
export function sphereGeometry(radius: number, segments: number): MeshData {
  const lon = Math.max(3, Math.floor(segments));
  const lat = Math.max(2, Math.floor(lon / 2));
  const vCount = (lat + 1) * (lon + 1);
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  let v = 0;
  for (let i = 0; i <= lat; i++) {
    const theta = (i / lat) * Math.PI;
    const st = Math.sin(theta), ct = Math.cos(theta);
    for (let j = 0; j <= lon; j++) {
      const phi = (j / lon) * Math.PI * 2;
      const x = Math.cos(phi) * st, y = ct, z = Math.sin(phi) * st;
      positions[v * 3] = x * radius; positions[v * 3 + 1] = y * radius; positions[v * 3 + 2] = z * radius;
      normals[v * 3] = x; normals[v * 3 + 1] = y; normals[v * 3 + 2] = z;
      uvs[v * 2] = j / lon; uvs[v * 2 + 1] = i / lat;
      v++;
    }
  }
  const indices = vCount < 65536 ? new Uint16Array(lat * lon * 6) : new Uint32Array(lat * lon * 6);
  let k = 0;
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * (lon + 1) + j, b = a + lon + 1;
      indices[k++] = a; indices[k++] = b; indices[k++] = a + 1;
      indices[k++] = b; indices[k++] = b + 1; indices[k++] = a + 1;
    }
  }
  return { positions, normals, uvs, indices };
}
