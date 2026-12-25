// Native Recast/Detour navigation for WINTER, running Recast's voxel navmesh pipeline and Detour's
// queries as WebAssembly (scripts/build-recast.sh). This is the production navigation backend; the
// triangle graph in index.ts remains only for code that has not moved yet.

export interface NavBuildParams {
  /** xz cell size, world units. */
  cellSize: number;
  /** y cell height, world units. */
  cellHeight: number;
  /** Agent height, world units. */
  agentHeight: number;
  /** Agent radius, world units. */
  agentRadius: number;
  /** Maximum ledge the agent can step onto, world units. */
  agentMaxClimb: number;
  /** Walkable slope limit in degrees. */
  maxSlopeDegrees: number;
  /** Maximum polygon edge length, in cells. 0 disables splitting. */
  maxEdgeLenCells?: number;
  /** Max deviation of the simplified contour, in cells. */
  maxSimplificationError?: number;
  /** Minimum region area in cells. */
  minRegionAreaCells?: number;
  /** Regions smaller than this (cells) merge into neighbours. */
  mergeRegionAreaCells?: number;
  /** Maximum vertices per polygon (3..6). */
  maxVertsPerPoly?: number;
  /** Detail mesh sample spacing, world units (0 disables). */
  detailSampleDist?: number;
  /** Detail mesh max error, world units. */
  detailSampleMaxError?: number;
}

export type Vec3Tuple = readonly [number, number, number];

/** Status codes returned by rn_build (see native/recast/recast_wasm.cc). */
export const BuildStatus = {
  Ok: 0,
  InvalidInput: 1,
  DegenerateBounds: 2,
  HeightfieldFailed: 3,
  NoWalkableArea: 4,
  NavDataFailed: 5,
  NavInitFailed: 6,
  OutOfMemory: 7,
} as const;

const BUILD_MESSAGES: Record<number, string> = {
  1: 'invalid input (need >= 3 vertices, >= 1 triangle, valid indices and parameters)',
  2: 'degenerate geometry bounds',
  3: 'Recast voxelisation failed',
  4: 'no walkable area was found (check slope, agent height and radius)',
  5: 'Detour could not create navmesh data',
  6: 'Detour rejected the navmesh data',
  7: 'out of memory',
};

const DT_FAILURE = 1 << 31;
const DT_SUCCESS = 1 << 30;
const DT_PARTIAL_RESULT = 1 << 6;  // vendored DetourStatus.h: "did not reach the end location"
const DT_INVALID_PARAM = 1 << 3;

export class NavError extends Error {}

export interface NativeRecastExports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  rn_alloc(size: number): number;
  rn_free(ptr: number): void;
  rn_build(verts: number, nv: number, tris: number, nt: number, params: number, outHandle: number): number;
  rn_destroy(handle: number): void;
  rn_nearest_poly(handle: number, center: number, halfExtents: number, outRef: number, outPoint: number): number;
  rn_find_path(handle: number, start: number, end: number, outPoints: number, maxPoints: number, outCount: number): number;
  rn_export_size(handle: number): number;
  rn_export(handle: number, out: number, capacity: number): number;
  rn_load(data: number, size: number, outHandle: number): number;
}

/** Minimal WASI preview1 imports for the Recast module (no files, no console, no clock). */
function wasiImports(getMemory: () => WebAssembly.Memory): WebAssembly.Imports {
  const ENOSYS = 52;
  return {
    wasi_snapshot_preview1: {
      fd_write: (_fd: number, _iovs: number, _iovsLen: number, nwritten: number) => {
        new DataView(getMemory().buffer).setUint32(nwritten, 0, true);
        return 0;
      },
      proc_exit: (code: number) => { throw new NavError(`native navigation exited with code ${code}`); },
      environ_sizes_get: () => ENOSYS,
      environ_get: () => ENOSYS,
      clock_time_get: () => ENOSYS,
      fd_close: () => ENOSYS,
      fd_seek: () => ENOSYS,
      fd_fdstat_get: () => ENOSYS,
    },
  };
}

export class RecastRuntime {
  private constructor(private readonly x: NativeRecastExports) {}

  /** Compiles and instantiates the navigation module. Pass the wasm bytes or a URL to recast.wasm. */
  static async create(source: BufferSource | string | URL): Promise<RecastRuntime> {
    let bytes: BufferSource;
    if (typeof source === 'string' || source instanceof URL) {
      const res = await fetch(source);
      if (!res.ok) throw new NavError(`cannot fetch recast.wasm (${res.status})`);
      bytes = await res.arrayBuffer();
    } else {
      bytes = source;
    }
    let memory: WebAssembly.Memory | undefined;
    const { instance } = await WebAssembly.instantiate(bytes, wasiImports(() => memory!));
    const exports = instance.exports as unknown as NativeRecastExports;
    memory = exports.memory;
    exports._initialize?.();
    return new RecastRuntime(exports);
  }

  /**
   * Builds a navmesh from triangle geometry. `positions` is a flat x,y,z list; `indices` is a flat list of
   * triangle vertex indices (3 per triangle). Throws NavError with the native reason on failure.
   */
  buildNavMesh(positions: Float32Array | readonly number[], indices: Uint32Array | readonly number[], params: NavBuildParams): NavMesh {
    const pos = positions instanceof Float32Array ? positions : Float32Array.from(positions);
    const idx = indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
    if (pos.length % 3 !== 0 || pos.length < 9) throw new NavError('positions must hold at least 3 vertices (x,y,z each)');
    if (idx.length % 3 !== 0 || idx.length === 0) throw new NavError('indices must hold whole triangles');
    const nv = pos.length / 3;
    const nt = idx.length / 3;
    const ps = packParams(params);

    const alloc = (bytes: number) => {
      const p = this.x.rn_alloc(Math.max(bytes, 4));
      if (!p) throw new NavError('out of memory');
      return p;
    };
    const pv = alloc(pos.byteLength);
    const pi = alloc(idx.byteLength);
    const pp = alloc(ps.byteLength);
    const pout = alloc(4);
    try {
      new Float32Array(this.x.memory.buffer, pv, pos.length).set(pos);
      new Uint32Array(this.x.memory.buffer, pi, idx.length).set(idx);
      new Float32Array(this.x.memory.buffer, pp, ps.length).set(ps);
      const status = this.x.rn_build(pv, nv, pi, nt, pp, pout);
      if (status !== BuildStatus.Ok) {
        throw new NavError(`navmesh build failed: ${BUILD_MESSAGES[status] ?? `status ${status}`}`);
      }
      const handle = new Uint32Array(this.x.memory.buffer, pout, 1)[0]!;
      return new NavMesh(this.x, handle);
    } finally {
      this.x.rn_free(pv);
      this.x.rn_free(pi);
      this.x.rn_free(pp);
      this.x.rn_free(pout);
    }
  }

  /** Loads a navmesh previously produced by NavMesh.export(). Throws NavError on invalid bytes. */
  loadNavMesh(bytes: Uint8Array): NavMesh {
    const p = this.x.rn_alloc(bytes.byteLength);
    const pout = this.x.rn_alloc(4);
    try {
      new Uint8Array(this.x.memory.buffer, p, bytes.byteLength).set(bytes);
      const status = this.x.rn_load(p, bytes.byteLength, pout);
      if (status !== 0) throw new NavError(status === 1 ? 'not a WINTER navmesh file' : `navmesh load failed (status ${status})`);
      return new NavMesh(this.x, new Uint32Array(this.x.memory.buffer, pout, 1)[0]!);
    } finally {
      this.x.rn_free(p);
      this.x.rn_free(pout);
    }
  }
}

/** A built navmesh. Call dispose() when it is no longer needed. */
export class NavMesh {
  private disposed = false;
  constructor(private readonly x: NativeRecastExports, private readonly handle: number) {}

  /** Nearest walkable point within `halfExtents` of `center`, or null when nothing walkable is in range. */
  nearestPoint(center: Vec3Tuple, halfExtents: Vec3Tuple = [2, 4, 2]): Vec3Tuple | null {
    this.assertLive();
    const pc = this.x.rn_alloc(12), ph = this.x.rn_alloc(12), pref = this.x.rn_alloc(4), ppt = this.x.rn_alloc(12);
    try {
      new Float32Array(this.x.memory.buffer, pc, 3).set(center);
      new Float32Array(this.x.memory.buffer, ph, 3).set(halfExtents);
      const st = this.x.rn_nearest_poly(this.handle, pc, ph, pref, ppt);
      if (!(st & DT_SUCCESS) || (st & DT_FAILURE)) return null;
      const ref = new Uint32Array(this.x.memory.buffer, pref, 1)[0]!;
      if (ref === 0) return null;
      const pt = new Float32Array(this.x.memory.buffer, ppt, 3);
      return [pt[0]!, pt[1]!, pt[2]!];
    } finally {
      this.x.rn_free(pc); this.x.rn_free(ph); this.x.rn_free(pref); this.x.rn_free(ppt);
    }
  }

  /**
   * Shortest walkable path from `start` to `end` as straight-line waypoints. `unreachable` means no route reaches
   * the goal (points is empty); `off-mesh` means the start or goal has no walkable surface within reach.
   */
  findPath(start: Vec3Tuple, end: Vec3Tuple, maxPoints = 256): { status: 'ok' | 'unreachable' | 'off-mesh'; complete: boolean; points: Vec3Tuple[] } {
    this.assertLive();
    if (!Number.isInteger(maxPoints) || maxPoints < 1) throw new RangeError('maxPoints must be a positive integer');
    const ps = this.x.rn_alloc(12), pe = this.x.rn_alloc(12);
    const pout = this.x.rn_alloc(maxPoints * 12);
    const pcount = this.x.rn_alloc(4);
    try {
      new Float32Array(this.x.memory.buffer, ps, 3).set(start);
      new Float32Array(this.x.memory.buffer, pe, 3).set(end);
      const st = this.x.rn_find_path(this.handle, ps, pe, pout, maxPoints, pcount);
      if (st & DT_FAILURE) {
        // Start or goal outside the mesh shows as an invalid parameter; a missing route shows as a failure too.
        if (st & DT_INVALID_PARAM) return { status: 'off-mesh', complete: false, points: [] };
        return { status: 'unreachable', complete: false, points: [] };
      }
      // Detour returns PARTIAL_RESULT when the goal polygon is not reachable; its points only lead to the
      // closest reachable spot, which is not a route to the goal, so report that as unreachable.
      if (st & DT_PARTIAL_RESULT) return { status: 'unreachable', complete: false, points: [] };
      const count = new Int32Array(this.x.memory.buffer, pcount, 1)[0]!;
      const flat = new Float32Array(this.x.memory.buffer, pout, count * 3);
      const points: Vec3Tuple[] = [];
      for (let i = 0; i < count; i++) points.push([flat[i * 3]!, flat[i * 3 + 1]!, flat[i * 3 + 2]!]);
      return { status: 'ok', complete: true, points };
    } finally {
      this.x.rn_free(ps); this.x.rn_free(pe); this.x.rn_free(pout); this.x.rn_free(pcount);
    }
  }

  /** Serialises the navmesh to bytes that loadNavMesh() accepts. */
  export(): Uint8Array {
    this.assertLive();
    const size = this.x.rn_export_size(this.handle);
    if (size === 0) throw new NavError('navmesh has no tile to export');
    const p = this.x.rn_alloc(size);
    try {
      const written = this.x.rn_export(this.handle, p, size);
      if (written !== size) throw new NavError('navmesh export wrote an unexpected size');
      return new Uint8Array(this.x.memory.buffer, p, size).slice();
    } finally {
      this.x.rn_free(p);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.x.rn_destroy(this.handle);
  }

  private assertLive(): void {
    if (this.disposed) throw new NavError('navmesh is disposed');
  }
}

function packParams(p: NavBuildParams): Float32Array {
  const out = new Float32Array(13);
  const set = (i: number, v: number, name: string) => {
    if (!Number.isFinite(v)) throw new NavError(`${name} must be finite`);
    out[i] = v;
  };
  set(0, p.cellSize, 'cellSize');
  set(1, p.cellHeight, 'cellHeight');
  set(2, p.agentHeight, 'agentHeight');
  set(3, p.agentRadius, 'agentRadius');
  set(4, p.agentMaxClimb, 'agentMaxClimb');
  set(5, p.maxSlopeDegrees, 'maxSlopeDegrees');
  set(6, p.maxEdgeLenCells ?? 12, 'maxEdgeLenCells');
  set(7, p.maxSimplificationError ?? 1.3, 'maxSimplificationError');
  set(8, p.minRegionAreaCells ?? 8, 'minRegionAreaCells');
  set(9, p.mergeRegionAreaCells ?? 20, 'mergeRegionAreaCells');
  set(10, p.maxVertsPerPoly ?? 6, 'maxVertsPerPoly');
  // Zero is not passed through: upstream Recast reads out of bounds for it (AUDIT/FAILURES.md F-10).
  set(11, p.detailSampleDist && p.detailSampleDist > 0 ? p.detailSampleDist : p.cellSize * 6, 'detailSampleDist');
  set(12, p.detailSampleMaxError ?? 1, 'detailSampleMaxError');
  return out;
}
