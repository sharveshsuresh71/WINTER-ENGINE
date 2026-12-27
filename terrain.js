// Browser-side terrain heightfield and mesh builder, matching desktop-electron/backend/terrain.cjs.
// Replays stored edits in order so exported games render the exact same terrain as the editor.

function hash(seed, x, z) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(seed, x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = x - x0;
  const tz = z - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = hash(seed, x0, z0);
  const b = hash(seed, x0 + 1, z0);
  const c = hash(seed, x0, z0 + 1);
  const d = hash(seed, x0 + 1, z0 + 1);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}

export function buildTerrain(def) {
  const n = def.resolution;
  const seed = def.seed ?? 0;
  const heights = new Float32Array(n * n);
  const materials = new Uint8Array(n * n);
  const scale = 3 / (n - 1);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      heights[j * n + i] = def.height * (0.6 * noise(seed, i * scale, j * scale) + 0.4 * noise(seed + 7, i * scale * 2.1, j * scale * 2.1));
    }
  }
  const cell = (i) => (i / (n - 1)) * def.size[0];
  const cellZ = (j) => (j / (n - 1)) * def.size[1];
  for (const edit of def.edits ?? []) {
    const { type, x, z, radius, amount = 0, material = 0 } = edit;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const dx = cell(i) - x;
        const dz = cellZ(j) - z;
        const d = Math.hypot(dx, dz);
        if (d > radius) continue;
        const w = 1 - d / radius;
        const k = j * n + i;
        if (type === "raise") {
          heights[k] = Math.min(def.height, Math.max(0, heights[k] + amount * w));
        } else if (type === "flatten") {
          heights[k] = heights[k] + (amount - heights[k]) * w;
        } else if (type === "smooth") {
          let sum = 0;
          let cnt = 0;
          for (let oj = -1; oj <= 1; oj++) {
            for (let oi = -1; oi <= 1; oi++) {
              const ii = i + oi;
              const jj = j + oj;
              if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
              sum += heights[jj * n + ii];
              cnt++;
            }
          }
          heights[k] = heights[k] + (sum / cnt - heights[k]) * w;
        } else if (type === "paint") {
          if (w > 0.5) materials[k] = material;
        }
      }
    }
  }
  return { resolution: n, heights, materials };
}

export function buildTerrainMeshData(def) {
  const { resolution: n, heights, materials } = buildTerrain(def);
  const [sx, sz] = def.size;
  const vertCount = n * n;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let j = 0; j < n; j++) {
    const v = j / (n - 1);
    const z = v * sz;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const x = u * sx;
      const k = j * n + i;
      positions[k * 3] = x;
      positions[k * 3 + 1] = heights[k];
      positions[k * 3 + 2] = z;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
    }
  }

  const dx = sx / (n - 1);
  const dz = sz / (n - 1);
  for (let j = 0; j < n; j++) {
    const j0 = Math.max(0, j - 1);
    const j1 = Math.min(n - 1, j + 1);
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      const hL = heights[j * n + i0];
      const hR = heights[j * n + i1];
      const hD = heights[j0 * n + i];
      const hU = heights[j1 * n + i];
      const nx = (hL - hR) / ((i1 - i0) * dx || 1);
      const ny = 1;
      const nz = (hD - hU) / ((j1 - j0) * dz || 1);
      const len = Math.hypot(nx, ny, nz) || 1;
      const k = j * n + i;
      normals[k * 3] = nx / len;
      normals[k * 3 + 1] = ny / len;
      normals[k * 3 + 2] = nz / len;
    }
  }

  const quadCount = (n - 1) * (n - 1);
  const IndexArray = vertCount > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(quadCount * 6);
  let ptr = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  return { positions, normals, uvs, indices, heights, materials, resolution: n };
}
