// Streaming world runtime: the layer that turns TerrainChunkStreamer decisions into host actions.
//
// The streamer (chunk-stream.ts) is pure and deterministic — it says which chunks should be
// resident. This controller owns everything around that decision:
//   - it calls the host exactly once per load/unload (deduplicated, no repeat calls while a chunk
//     stays resident),
//   - it tracks in-flight loads (a host may return a promise; the chunk is only "streamed" once
//     the promise resolves),
//   - it recovers from failures: a rejected/throwing load is retried on later updates with a
//     deterministic backoff counted in updates (never wall-clock), and after the retry budget is
//     spent the chunk is reported in diagnostics() instead of being retried forever,
//   - it selects the LOD level per chunk from viewer distance with per-chunk hysteresis, re-checks
//     streamed chunks every update, and asks the host (when it supports it) to switch levels, so a
//     viewer standing on a level boundary does not flicker between two mesh levels,
//   - dispose() unloads every resident chunk through the host and refuses further updates.
//
// The engine's own terrain is scene-based heightfield content, not chunked meshes; this controller
// is the integration layer a chunked world (game content, streamed scenes, HLOD-authored levels)
// runs on. Hosts plug in their asset pipeline, entity lifecycle and physics/nav activation.
//
// Pure and deterministic: no GPU, no wall clock, no randomness — the same viewer history always
// produces the same host call sequence.

import { TerrainChunkStreamer, chunkKey, type ChunkCoord, type ChunkStreamOptions } from './chunk-stream.js';
import { LodHysteresis, lodIndex } from '../runtime/lod.js';

/** What a chunked world does with the streamer's decisions. All methods may be async. */
export interface StreamingWorldHost {
  /** Bring the chunk's content into the world at the selected LOD level. */
  loadChunk(coord: ChunkCoord, lod: number): void | Promise<void>;
  /** Remove the chunk's content. Called exactly once per unload decision. */
  unloadChunk(coord: ChunkCoord): void | Promise<void>;
  /**
   * Optional: switch an already-streamed chunk to a different LOD level (visibility transition).
   * When absent, level changes are tracked internally but not pushed to the host.
   */
  setChunkLod?(coord: ChunkCoord, lod: number): void | Promise<void>;
}

export interface StreamingWorldOptions extends ChunkStreamOptions {
  /**
   * Ascending camera distances at which chunks switch to a coarser LOD level (empty = level 0
   * everywhere). Per-chunk hysteresis stops boundary flicker; `lodHysteresis` scales the band.
   */
  lodThresholds?: readonly number[];
  /** Hysteresis fraction for LOD switching (default 0.1). */
  lodHysteresis?: number;
  /** Load attempts per chunk before giving up and reporting (default 3, minimum 1). */
  maxLoadAttempts?: number;
}

type ChunkState = "pending" | "streamed" | "failed";

interface ChunkRecord {
  coord: ChunkCoord;
  state: ChunkState;
  attempts: number;
  /** Updates to wait before the next retry attempt (deterministic backoff). */
  retryIn: number;
  /** Per-chunk LOD selector with hysteresis. */
  lod: LodHysteresis<number>;
  /** Last LOD level handed to the host (or selected internally when the host has no setChunkLod). */
  lastLod: number;
}

export interface StreamingWorldDiagnostics {
  resident: number;
  streamed: number;
  pending: number;
  failed: ChunkCoord[];
  loadCalls: number;
  unloadCalls: number;
}

export class StreamingWorld {
  readonly streamer: TerrainChunkStreamer;
  private readonly host: StreamingWorldHost;
  private readonly thresholds: readonly number[];
  private readonly hysteresis: number;
  private readonly maxAttempts: number;
  private readonly chunks = new Map<string, ChunkRecord>();
  private disposed = false;
  private loadCalls = 0;
  private unloadCalls = 0;

  constructor(host: StreamingWorldHost, options: StreamingWorldOptions) {
    this.host = host;
    this.streamer = new TerrainChunkStreamer(options);
    this.thresholds = options.lodThresholds ?? [];
    this.hysteresis = options.lodHysteresis ?? 0.1;
    this.maxAttempts = Math.max(1, Math.floor(options.maxLoadAttempts ?? 3));
    if (this.thresholds.some((d, i) => d < 0 || (i > 0 && d < this.thresholds[i - 1]))) {
      throw new RangeError("lodThresholds must be non-negative and ascending");
    }
  }

  private makeLodSelector(): LodHysteresis<number> {
    // lodIndex semantics: level k is active for distance in [t[k-1], t[k]) with t[-1] = 0, so the
    // level list starts at distance 0 and each threshold opens the next (coarser) level.
    const levels = [{ distance: 0, asset: 0 }, ...this.thresholds.map((distance, i) => ({ distance, asset: i + 1 }))];
    return new LodHysteresis(levels, this.hysteresis);
  }

  /**
   * Advances the world for a viewer position: applies the streamer's decisions to the host,
   * retries due failed loads, re-checks LOD levels, and settles in-flight promises. Returns what
   * this update did.
   */
  update(viewer: { x: number; z: number }): { loads: ChunkCoord[]; unloads: ChunkCoord[]; retries: number } {
    if (this.disposed) throw new Error("StreamingWorld is disposed");
    const step = this.streamer.update(viewer);

    // Newly wanted chunks: register a record with a fresh LOD selector.
    for (const coord of step.loads) {
      this.chunks.set(chunkKey(coord), {
        coord,
        state: "pending",
        attempts: 0,
        retryIn: 0,
        lod: this.makeLodSelector(),
        lastLod: -1,
      });
    }

    // Unload decisions: ask the host exactly once and drop the record (a reload starts fresh).
    const unloads: ChunkCoord[] = [];
    for (const coord of step.unloads) {
      const key = chunkKey(coord);
      this.chunks.delete(key);
      unloads.push(coord);
      this.unloadCalls++;
      this.callHost(() => this.host.unloadChunk(coord));
    }

    // Load/retry/LOD passes over the resident set.
    let retries = 0;
    for (const record of this.chunks.values()) {
      const distance = this.distanceTo(record.coord, viewer);

      if (record.state === "streamed") {
        // Visibility transitions: push level changes when the host supports it.
        const level = record.lod.select(distance);
        if (level !== record.lastLod) {
          record.lastLod = level;
          if (typeof this.host.setChunkLod === "function") {
            this.callHost(() => this.host.setChunkLod!(record.coord, level));
          }
        }
        continue;
      }

      if (record.state === "failed") {
        if (record.retryIn > 0) { record.retryIn--; continue; }
        if (record.attempts >= this.maxAttempts) continue; // given up; diagnostics reports it
      } else if (record.state === "pending" && record.attempts > 0) {
        continue; // an async attempt is in flight
      }

      // First attempt or a due retry.
      if (record.state === "failed") {
        record.attempts++;
        record.retryIn = record.attempts; // deterministic backoff in updates
        retries++;
      } else {
        record.attempts = 1;
      }
      const lod = record.lod.select(distance);
      record.lastLod = lod;
      this.loadCalls++;
      this.attemptLoad(record, lod);
    }

    return { loads: step.loads, unloads, retries };
  }

  private attemptLoad(record: ChunkRecord, lod: number): void {
    const key = chunkKey(record.coord);
    try {
      const result = this.host.loadChunk(record.coord, lod);
      if (result && typeof (result as Promise<void>).then === "function") {
        (result as Promise<void>).then(
          () => { if (!this.disposed && this.chunks.get(key) === record) record.state = "streamed"; },
          () => { if (!this.disposed && this.chunks.get(key) === record) { record.state = "failed"; record.retryIn = record.attempts; } },
        );
      } else {
        record.state = "streamed";
      }
    } catch {
      record.state = "failed";
      record.retryIn = record.attempts;
    }
  }

  private distanceTo(coord: ChunkCoord, viewer: { x: number; z: number }): number {
    const cs = this.streamer.chunkSize;
    const dx = (coord.x + 0.5) * cs - viewer.x;
    const dz = (coord.z + 0.5) * cs - viewer.z;
    return Math.hypot(dx, dz);
  }

  /** Runs a host call; async rejections are the host's to handle, decisions stay deterministic. */
  private callHost(fn: () => void | Promise<void>): void {
    try {
      const result = fn();
      if (result && typeof (result as Promise<void>).then === "function") {
        (result as Promise<void>).catch(() => { /* host-side failure; streaming decisions continue */ });
      }
    } catch { /* a throwing unload must not corrupt the resident set */ }
  }

  isStreamed(coord: ChunkCoord): boolean {
    const record = this.chunks.get(chunkKey(coord));
    return record !== undefined && record.state === "streamed";
  }

  /** The LOD level currently selected for a resident chunk (-1 when not resident). */
  lodOf(coord: ChunkCoord): number {
    return this.chunks.get(chunkKey(coord))?.lastLod ?? -1;
  }

  diagnostics(): StreamingWorldDiagnostics {
    let streamed = 0;
    let pending = 0;
    const failed: ChunkCoord[] = [];
    for (const record of this.chunks.values()) {
      if (record.state === "streamed") streamed++;
      else if (record.state === "pending") pending++;
      else if (record.attempts >= this.maxAttempts) failed.push(record.coord);
    }
    return {
      resident: this.chunks.size,
      streamed,
      pending,
      failed,
      loadCalls: this.loadCalls,
      unloadCalls: this.unloadCalls,
    };
  }

  /** Unloads every resident chunk through the host and refuses further updates. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const record of this.chunks.values()) {
      this.unloadCalls++;
      this.callHost(() => this.host.unloadChunk(record.coord));
    }
    this.chunks.clear();
  }
}

// Re-exported for hosts that build LOD threshold lists from quality presets.
export { lodIndex };
