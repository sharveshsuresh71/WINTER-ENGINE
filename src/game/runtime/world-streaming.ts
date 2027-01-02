// World Streaming — Chunk loading/unloading + memory budgets for WINTER ENGINE
//
// Implements a tile-based world streaming system with priority-based loading,
// memory budget enforcement, and seamless chunk transitions.
//
// Architecture:
//   - World divided into uniform chunks (configurable size)
//   - Each chunk contains: terrain, entities, navmesh, resources
//   - Priority queue for loading based on camera distance/direction
//   - LRU eviction with memory budget enforcement
//   - Async loading with progress tracking

import type { V3 as Vec3 } from "./animation.js";

export interface ChunkCoord {
  x: number;
  z: number;
}

export interface WorldChunk {
  coord: ChunkCoord;
  bounds: ChunkBounds;
  state: ChunkState;
  priority: number;
  lastAccessed: number;
  memoryBytes: number;
  terrain?: ChunkTerrain;
  entities: ChunkEntity[];
  navmesh?: Uint8Array;
  resources: ChunkResource[];
  loadPromise?: Promise<void>;
  abortController?: AbortController;
}

export interface ChunkBounds {
  min: Vec3;
  max: Vec3;
  center: Vec3;
}

export type ChunkState = "unloaded" | "loading" | "loaded" | "active" | "evicting" | "error";

export interface ChunkTerrain {
  heightData: Float32Array;
  resolution: number;
  cellSize: number;
  materialId: number;
}

export interface ChunkEntity {
  id: string;
  type: string;
  position: Vec3;
  rotation: [number, number, number, number];
  scale: Vec3;
  components: Record<string, any>;
}

export interface ChunkResource {
  type: "mesh" | "texture" | "audio" | "animation" | "script";
  uri: string;
  memoryBytes: number;
  loaded: boolean;
}

export interface StreamingOptions {
  chunkSize: number;              // World units per chunk
  viewDistance: number;           // Chunks to load around camera
  maxMemoryBytes: number;         // Total memory budget
  maxConcurrentLoads: number;     // Parallel load limit
  preloadMargin: number;          // Extra chunks beyond view distance
  evictionPolicy: "lru" | "fifo" | "priority";
  loadTimeoutMs: number;
}

export interface StreamingStats {
  totalChunks: number;
  loadedChunks: number;
  activeChunks: number;
  loadingChunks: number;
  memoryUsedBytes: number;
  memoryBudgetBytes: number;
  loadQueueLength: number;
  evictionsPerSecond: number;
  avgLoadTimeMs: number;
}

export interface LoadRequest {
  coord: ChunkCoord;
  priority: number;
  resolve: (chunk: WorldChunk) => void;
  reject: (error: Error) => void;
  abortSignal: AbortSignal;
}

/**
 * Converts world position to chunk coordinate.
 */
export function worldToChunk(pos: Vec3, chunkSize: number): ChunkCoord {
  return {
    x: Math.floor(pos[0] / chunkSize),
    z: Math.floor(pos[2] / chunkSize),
  };
}

/**
 * Converts chunk coordinate to world bounds.
 */
export function chunkToBounds(coord: ChunkCoord, chunkSize: number): ChunkBounds {
  const minX = coord.x * chunkSize;
  const minZ = coord.z * chunkSize;
  const maxX = minX + chunkSize;
  const maxZ = minZ + chunkSize;
  return {
    min: [minX, -1000, minZ],
    max: [maxX, 1000, maxZ],
    center: [minX + chunkSize * 0.5, 0, minZ + chunkSize * 0.5],
  };
}

/**
 * Computes chunk priority based on camera position and direction.
 * Higher priority = should be loaded first.
 */
export function computeChunkPriority(
  chunk: ChunkCoord,
  cameraChunk: ChunkCoord,
  cameraDirection: Vec3,
  viewDistance: number
): number {
  const dx = chunk.x - cameraChunk.x;
  const dz = chunk.z - cameraChunk.z;
  const distSq = dx * dx + dz * dz;
  const maxDistSq = viewDistance * viewDistance;

  if (distSq > maxDistSq) return -1; // Outside view distance

  // Base priority: inverse distance
  let priority = 10000 / (distSq + 1);

  // Boost priority in camera forward direction
  const toChunk: Vec3 = [dx, 0, dz];
  const dot = toChunk[0] * cameraDirection[0] + toChunk[2] * cameraDirection[2];
  const forwardBoost = Math.max(0, dot) * 100;

  // Center chunk gets maximum priority
  if (dx === 0 && dz === 0) priority += 10000;

  return priority + forwardBoost;
}

/**
 * World Streaming Manager - handles chunk loading/unloading with memory budgets.
 */
export class WorldStreamingManager {
  private chunks = new Map<string, WorldChunk>();
  private loadQueue: LoadRequest[] = [];
  private activeLoads = 0;
  private options: StreamingOptions;
  private cameraChunk: ChunkCoord = { x: 0, z: 0 };
  private cameraDirection: Vec3 = [0, 0, -1];
  private stats: StreamingStats = {
    totalChunks: 0,
    loadedChunks: 0,
    activeChunks: 0,
    loadingChunks: 0,
    memoryUsedBytes: 0,
    memoryBudgetBytes: 0,
    loadQueueLength: 0,
    evictionsPerSecond: 0,
    avgLoadTimeMs: 0,
  };
  private evictionTimestamps: number[] = [];
  private loadTimes: number[] = [];
  private updateCallback?: (chunk: WorldChunk, event: "load" | "unload" | "activate" | "deactivate") => void;

  constructor(options: StreamingOptions, loader: ChunkLoader) {
    this.options = options;
    this.loader = loader;
    this.stats.memoryBudgetBytes = options.maxMemoryBytes;
  }

  private loader: ChunkLoader;

  /**
   * Sets the loader implementation for chunk data.
   */
  setLoader(loader: ChunkLoader): void {
    this.loader = loader;
  }

  /**
   * Registers a callback for chunk state changes.
   */
  onChunkEvent(callback: (chunk: WorldChunk, event: "load" | "unload" | "activate" | "deactivate") => void): void {
    this.updateCallback = callback;
  }

  /**
   * Updates camera position and processes streaming.
   */
  update(cameraPosition: Vec3, cameraDirection: Vec3): void {
    this.cameraChunk = worldToChunk(cameraPosition, this.options.chunkSize);
    this.cameraDirection = cameraDirection;

    // Update priorities for all chunks
    this.updatePriorities();

    // Process load queue
    this.processLoadQueue();

    // Enforce memory budget
    this.enforceMemoryBudget();

    // Update stats
    this.updateStats();
  }

  private updatePriorities(): void {
    for (const chunk of this.chunks.values()) {
      chunk.priority = computeChunkPriority(
        chunk.coord,
        this.cameraChunk,
        this.cameraDirection,
        this.options.viewDistance
      );
    }
  }

  private processLoadQueue(): void {
    // Sort by priority (highest first)
    this.loadQueue.sort((a, b) => b.priority - a.priority);
    this.stats.loadQueueLength = this.loadQueue.length;

    while (this.activeLoads < this.options.maxConcurrentLoads && this.loadQueue.length > 0) {
      const request = this.loadQueue.shift()!;
      this.activeLoads++;
      this.loadChunk(request);
    }
  }

  private async loadChunk(request: LoadRequest): Promise<void> {
    const startTime = performance.now();
    const key = this.chunkKey(request.coord);
    let chunk = this.chunks.get(key);

    if (!chunk) {
      chunk = {
        coord: request.coord,
        bounds: chunkToBounds(request.coord, this.options.chunkSize),
        state: "loading",
        priority: request.priority,
        lastAccessed: Date.now(),
        memoryBytes: 0,
        entities: [],
        resources: [],
      };
      this.chunks.set(key, chunk);
    } else if (chunk.state === "loaded" || chunk.state === "active") {
      // Already loaded
      this.activeLoads--;
      request.resolve(chunk);
      return;
    }

    chunk.state = "loading";
    chunk.abortController = new AbortController();
    request.abortSignal.addEventListener("abort", () => chunk.abortController?.abort());

    try {
      const data = await this.loader.loadChunk(request.coord, request.abortSignal);
      chunk.terrain = data.terrain;
      chunk.entities = data.entities;
      chunk.navmesh = data.navmesh;
      chunk.resources = data.resources;
      chunk.memoryBytes = this.calculateChunkMemory(chunk);
      chunk.state = "loaded";
      chunk.lastAccessed = Date.now();
      this.stats.memoryUsedBytes += chunk.memoryBytes;

      this.updateCallback?.(chunk, "load");
      request.resolve(chunk);
    } catch (error) {
      chunk.state = "error";
      request.reject(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.activeLoads--;
      const loadTime = performance.now() - startTime;
      this.loadTimes.push(loadTime);
      if (this.loadTimes.length > 100) this.loadTimes.shift();
    }
  }

  private calculateChunkMemory(chunk: WorldChunk): number {
    let bytes = 0;
    if (chunk.terrain) bytes += chunk.terrain.heightData.byteLength;
    if (chunk.navmesh) bytes += chunk.navmesh.byteLength;
    for (const res of chunk.resources) bytes += res.memoryBytes;
    // Estimate entity memory
    bytes += chunk.entities.length * 1024;
    return bytes;
  }

  private enforceMemoryBudget(): void {
    if (this.stats.memoryUsedBytes <= this.options.maxMemoryBytes) return;

    // Get eviction candidates (loaded but not active, sorted by priority)
    const candidates = Array.from(this.chunks.values())
      .filter(c => c.state === "loaded" && c.priority < 0)
      .sort((a, b) => a.priority - b.priority); // Lowest priority first

    for (const chunk of candidates) {
      if (this.stats.memoryUsedBytes <= this.options.maxMemoryBytes * 0.9) break; // Leave 10% headroom
      this.evictChunk(chunk);
    }
  }

  private evictChunk(chunk: WorldChunk): void {
    if (chunk.state !== "loaded" && chunk.state !== "active") return;

    chunk.state = "evicting";
    chunk.abortController?.abort();

    // Unload resources
    if (chunk.terrain) chunk.terrain = undefined;
    if (chunk.navmesh) chunk.navmesh = undefined;
    chunk.resources.forEach(r => { r.loaded = false; });
    chunk.resources = [];
    chunk.entities = [];

    this.stats.memoryUsedBytes -= chunk.memoryBytes;
    chunk.memoryBytes = 0;
    chunk.state = "unloaded";

    this.updateCallback?.(chunk, "unload");
    this.evictionTimestamps.push(Date.now());
  }

  /**
   * Requests a chunk to be loaded (high priority).
   */
  requestChunk(coord: ChunkCoord, priority = 1000): Promise<WorldChunk> {
    return new Promise((resolve, reject) => {
      const key = this.chunkKey(coord);
      const existing = this.chunks.get(key);

      if (existing && (existing.state === "loaded" || existing.state === "active")) {
        existing.lastAccessed = Date.now();
        existing.priority = Math.max(existing.priority, priority);
        resolve(existing);
        return;
      }

      const abortController = new AbortController();
      this.loadQueue.push({
        coord,
        priority,
        resolve,
        reject,
        abortSignal: abortController.signal,
      });
    });
  }

  /**
   * Gets chunk at coordinate (loads if necessary).
   */
  async getChunk(coord: ChunkCoord): Promise<WorldChunk | null> {
    const key = this.chunkKey(coord);
    const existing = this.chunks.get(key);

    if (existing) {
      existing.lastAccessed = Date.now();
      return existing;
    }

    return this.requestChunk(coord, 5000);
  }

  /**
   * Gets all chunks within view distance.
   */
  getVisibleChunks(): WorldChunk[] {
    const result: WorldChunk[] = [];
    const viewDist = this.options.viewDistance;

    for (const chunk of this.chunks.values()) {
      if (chunk.state !== "loaded" && chunk.state !== "active") continue;

      const dx = chunk.coord.x - this.cameraChunk.x;
      const dz = chunk.coord.z - this.cameraChunk.z;
      if (dx * dx + dz * dz <= viewDist * viewDist) {
        result.push(chunk);
      }
    }
    return result;
  }

  /**
   * Activates a chunk (makes it the current focus).
   */
  activateChunk(coord: ChunkCoord): void {
    const key = this.chunkKey(coord);
    const chunk = this.chunks.get(key);
    if (!chunk || chunk.state !== "loaded") return;

    chunk.state = "active";
    chunk.priority += 10000; // Boost priority
    this.updateCallback?.(chunk, "activate");
  }

  /**
   * Deactivates a chunk.
   */
  deactivateChunk(coord: ChunkCoord): void {
    const key = this.chunkKey(coord);
    const chunk = this.chunks.get(key);
    if (!chunk || chunk.state !== "active") return;

    chunk.state = "loaded";
    chunk.priority -= 10000;
    this.updateCallback?.(chunk, "deactivate");
  }

  private chunkKey(coord: ChunkCoord): string {
    return `${coord.x},${coord.z}`;
  }

  private updateStats(): void {
    let loaded = 0, active = 0, loading = 0;
    for (const chunk of this.chunks.values()) {
      if (chunk.state === "loaded") loaded++;
      else if (chunk.state === "active") active++;
      else if (chunk.state === "loading") loading++;
    }

    const now = Date.now();
    this.evictionTimestamps = this.evictionTimestamps.filter(t => now - t < 1000);

    this.stats = {
      totalChunks: this.chunks.size,
      loadedChunks: loaded,
      activeChunks: active,
      loadingChunks: loading,
      memoryUsedBytes: this.stats.memoryUsedBytes,
      memoryBudgetBytes: this.options.maxMemoryBytes,
      loadQueueLength: this.loadQueue.length,
      evictionsPerSecond: this.evictionTimestamps.length,
      avgLoadTimeMs: this.loadTimes.length > 0
        ? this.loadTimes.reduce((a, b) => a + b, 0) / this.loadTimes.length
        : 0,
    };
  }

  getStats(): StreamingStats {
    return { ...this.stats };
  }

  /**
   * Preloads chunks in a radius around a coordinate.
   */
  async preloadRadius(center: ChunkCoord, radius: number): Promise<void> {
    const promises: Promise<WorldChunk>[] = [];
    for (let x = -radius; x <= radius; x++) {
      for (let z = -radius; z <= radius; z++) {
        const coord = { x: center.x + x, z: center.z + z };
        if (x * x + z * z <= radius * radius) {
          promises.push(this.requestChunk(coord, 100));
        }
      }
    }
    await Promise.all(promises);
  }

  /**
   * Clears all chunks and resets state.
   */
  clear(): void {
    for (const chunk of this.chunks.values()) {
      chunk.abortController?.abort();
    }
    this.chunks.clear();
    this.loadQueue.length = 0;
    this.activeLoads = 0;
    this.stats.memoryUsedBytes = 0;
    this.evictionTimestamps = [];
    this.loadTimes = [];
  }
}

/**
 * Interface for chunk loading implementations.
 */
export interface ChunkLoader {
  loadChunk(coord: ChunkCoord, abortSignal: AbortSignal): Promise<{
    terrain?: ChunkTerrain;
    entities: ChunkEntity[];
    navmesh?: Uint8Array;
    resources: ChunkResource[];
  }>;
}

/**
 * File-based chunk loader for development/testing.
 */
export class FileChunkLoader implements ChunkLoader {
  private baseUrl: string;
  private cache = new Map<string, any>();

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async loadChunk(coord: ChunkCoord, abortSignal: AbortSignal): Promise<any> {
    const key = `${coord.x},${coord.z}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const url = `${this.baseUrl}/chunk_${coord.x}_${coord.z}.json`;
    const response = await fetch(url, { signal: abortSignal });
    if (!response.ok) throw new Error(`Failed to load chunk: ${response.status}`);

    const data = await response.json();
    this.cache.set(key, data);
    return data;
  }
}

/**
 * Procedural chunk loader for infinite worlds.
 */
export class ProceduralChunkLoader implements ChunkLoader {
  private seed: number;

  constructor(seed = 42) {
    this.seed = seed;
  }

  async loadChunk(coord: ChunkCoord, abortSignal: AbortSignal): Promise<any> {
    // Simulate async loading
    await new Promise(r => setTimeout(r, 10 + Math.random() * 50));

    // Generate deterministic terrain
    const resolution = 65;
    const cellSize = 2;
    const heightData = new Float32Array(resolution * resolution);

    for (let z = 0; z < resolution; z++) {
      for (let x = 0; x < resolution; x++) {
        const wx = coord.x * 128 + x * cellSize;
        const wz = coord.z * 128 + z * cellSize;
        // Simple noise function
        const noise = this.noise2D(wx * 0.01, wz * 0.01) * 10;
        heightData[z * resolution + x] = noise;
      }
    }

    return {
      terrain: {
        heightData,
        resolution,
        cellSize,
        materialId: 0,
      },
      entities: [],
      navmesh: undefined,
      resources: [],
    };
  }

  private noise2D(x: number, y: number): number {
    const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return (n - Math.floor(n)) * 2 - 1;
  }
}