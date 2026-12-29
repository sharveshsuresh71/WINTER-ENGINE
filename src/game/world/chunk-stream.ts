// Terrain chunk streaming: positions in, load/unload decisions out. Pure and deterministic —
// no GPU, no wall clock — so the same viewer path always produces the same decisions and the
// logic can be tested headlessly.
//
// Two radii give hysteresis. A chunk loads when its centre is within `loadRadius` of the viewer,
// but only unloads once it is beyond `unloadRadius` (strictly larger). A chunk sitting on the
// load boundary therefore stays resident while the viewer jitters across that boundary instead
// of loading and unloading every frame.
//
// The resident set never exceeds `maxResident`. Loads are admitted nearest-first (the chunk
// under the viewer first), and when the budget still binds, the farthest resident chunks are
// evicted first, so a stationary viewer converges to a stable set instead of churning.

/** Integer chunk coordinates in chunk space; chunk (x, z) covers world [x*size, (x+1)*size). */
export interface ChunkCoord {
  x: number;
  z: number;
}

export interface ChunkStreamOptions {
  /** World units per chunk edge. Must be > 0. */
  chunkSize: number;
  /** Chunks whose centre is within this many world units of the viewer are loaded. Must be > 0. */
  loadRadius: number;
  /** Chunks unload only beyond this radius. Must exceed `loadRadius`: the band between the two
   *  radii is the hysteresis that stops boundary thrash. */
  unloadRadius: number;
  /** Hard cap on resident chunks. Must be an integer >= 1. */
  maxResident: number;
}

export interface ChunkStreamStep {
  /** Chunks to build this update: the chunk under the viewer first, then nearest-first
   *  (ties broken by z, then x). */
  loads: ChunkCoord[];
  /** Chunks to destroy this update, ascending by z, then x. */
  unloads: ChunkCoord[];
}

export function chunkKey(c: ChunkCoord): string {
  return `${c.x},${c.z}`;
}

/** Ascending by z, then x — the row-major order used for emitted unloads and resident(). */
function byZThenX(a: ChunkCoord, b: ChunkCoord): number {
  return a.z !== b.z ? a.z - b.z : a.x - b.x;
}

interface Candidate {
  c: ChunkCoord;
  d2: number;     // squared distance from viewer to chunk centre
  under: boolean; // the chunk containing the viewer
}

/** Under-viewer chunk first (it is always wanted and never evicted), then nearest-first. */
function byPriority(a: Candidate, b: Candidate): number {
  if (a.under !== b.under) return a.under ? -1 : 1;
  if (a.d2 !== b.d2) return a.d2 - b.d2;
  return a.c.z !== b.c.z ? a.c.z - b.c.z : a.c.x - b.c.x;
}

export class TerrainChunkStreamer {
  readonly chunkSize: number;
  readonly loadRadius: number;
  readonly unloadRadius: number;
  readonly maxResident: number;
  private readonly keys = new Set<string>();
  private readonly coords = new Map<string, ChunkCoord>();

  constructor(options: ChunkStreamOptions) {
    const { chunkSize, loadRadius, unloadRadius, maxResident } = options;
    if (!(chunkSize > 0)) throw new RangeError(`chunkSize must be > 0, got ${chunkSize}`);
    if (!(loadRadius > 0)) throw new RangeError(`loadRadius must be > 0, got ${loadRadius}`);
    if (!(unloadRadius > loadRadius)) {
      throw new RangeError(`unloadRadius must exceed loadRadius (hysteresis band), got ${unloadRadius} <= ${loadRadius}`);
    }
    if (!Number.isInteger(maxResident) || maxResident < 1) {
      throw new RangeError(`maxResident must be an integer >= 1, got ${maxResident}`);
    }
    this.chunkSize = chunkSize;
    this.loadRadius = loadRadius;
    this.unloadRadius = unloadRadius;
    this.maxResident = maxResident;
  }

  get residentCount(): number {
    return this.keys.size;
  }

  /** Resident chunks, ascending by z, then x. */
  resident(): ChunkCoord[] {
    return [...this.coords.values()].sort(byZThenX);
  }

  isResident(c: ChunkCoord): boolean {
    return this.keys.has(chunkKey(c));
  }

  /**
   * Advances the stream for a viewer position: unloads chunks that have left the hysteresis band,
   * evicts the farthest chunks if the budget binds, then loads wanted chunks nearest-first.
   * Deterministic: the same viewer history always yields the same decisions.
   */
  update(viewer: { x: number; z: number }): ChunkStreamStep {
    if (!Number.isFinite(viewer.x) || !Number.isFinite(viewer.z)) {
      throw new RangeError('viewer position must be finite numbers');
    }
    const cs = this.chunkSize;
    const r2 = this.loadRadius * this.loadRadius;
    const u2 = this.unloadRadius * this.unloadRadius;
    const underX = Math.floor(viewer.x / cs);
    const underZ = Math.floor(viewer.z / cs);
    const underKey = chunkKey({ x: underX, z: underZ });

    // Wanted chunks: every chunk centre within loadRadius, plus the chunk under the viewer —
    // always, whatever the radius, so the viewer is never standing on unloaded ground.
    const wanted = new Map<string, Candidate>();
    const centre2 = (cx: number, cz: number): number => {
      const dx = (cx + 0.5) * cs - viewer.x;
      const dz = (cz + 0.5) * cs - viewer.z;
      return dx * dx + dz * dz;
    };
    wanted.set(underKey, { c: { x: underX, z: underZ }, d2: centre2(underX, underZ), under: true });
    const minCx = Math.floor((viewer.x - this.loadRadius) / cs) - 1;
    const maxCx = Math.floor((viewer.x + this.loadRadius) / cs) + 1;
    const minCz = Math.floor((viewer.z - this.loadRadius) / cs) - 1;
    const maxCz = Math.floor((viewer.z + this.loadRadius) / cs) + 1;
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = chunkKey({ x: cx, z: cz });
        if (key === underKey) continue;
        const d2 = centre2(cx, cz);
        if (d2 <= r2) wanted.set(key, { c: { x: cx, z: cz }, d2, under: false });
      }
    }

    // 1. Hysteresis unload: only chunks beyond unloadRadius leave. The chunk under the viewer
    //    is wanted, so it is never unloaded here.
    const unloads: ChunkCoord[] = [];
    const survivors: Candidate[] = [];
    for (const [key, c] of this.coords) {
      const d2 = centre2(c.x, c.z);
      if (d2 > u2 && key !== underKey) {
        unloads.push(c);
        this.keys.delete(key);
        this.coords.delete(key);
      } else {
        survivors.push({ c, d2, under: key === underKey });
      }
    }

    // 2. Budget: evict farthest first. The under-viewer chunk sorts first, so it is never the
    //    victim while any other resident chunk exists.
    survivors.sort(byPriority);
    while (this.keys.size > this.maxResident && survivors.length > 0) {
      const victim = survivors.pop()!;
      unloads.push(victim.c);
      this.keys.delete(chunkKey(victim.c));
      this.coords.delete(chunkKey(victim.c));
    }

    // 3. Loads: wanted chunks nearest-first, the under-viewer chunk first, until the budget holds.
    const loads: ChunkCoord[] = [];
    for (const w of [...wanted.values()].sort(byPriority)) {
      const key = chunkKey(w.c);
      if (this.keys.has(key)) continue;
      if (!w.under && this.keys.size >= this.maxResident) break;
      this.keys.add(key);
      this.coords.set(key, w.c);
      loads.push(w.c);
    }

    return { loads, unloads: unloads.sort(byZThenX) };
  }
}
