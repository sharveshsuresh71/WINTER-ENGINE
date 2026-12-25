/**
 * ozz-animation runtime for Winter (default skeletal animation backend).
 *
 * The C++ runtime is compiled to WebAssembly by scripts/build-ozz.sh. Rigs and clips are .ozz
 * files produced from glTF by tools/bin/gltf2ozz. Sampling returns one column-major 4x4
 * model-space matrix per joint, so the output plugs straight into a skinning palette.
 */
export interface OzzExports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  oz_alloc(size: number): number;
  oz_free(ptr: number): void;
  oz_skeleton_load(ptr: number, size: number): number;
  oz_skeleton_joint_count(handle: number): number;
  oz_skeleton_free(handle: number): void;
  oz_animation_load(ptr: number, size: number): number;
  oz_animation_duration(handle: number): number;
  oz_animation_free(handle: number): void;
  oz_sampler_create(skeleton: number, animation: number): number;
  oz_sampler_free(handle: number): void;
  oz_sampler_sample(handle: number, time: number, out: number): number;
  oz_blend(skeleton: number, samplers: number, times: number, weights: number, count: number, out: number): number;
}

export class OzzError extends Error {}

/** Minimal WASI preview1 imports. Enough for the runtime (no files, no console, no clock use). */
function wasiImports(getMemory: () => WebAssembly.Memory): WebAssembly.Imports {
  const ENOSYS = 52;
  return {
    wasi_snapshot_preview1: {
      fd_write: (_fd: number, iovs: number, iovsLen: number, nwritten: number) => {
        const view = new DataView(getMemory().buffer);
        view.setUint32(nwritten, 0, true);
        void iovs; void iovsLen;
        return 0;
      },
      fd_close: () => 0,
      fd_seek: () => ENOSYS,
      fd_read: () => ENOSYS,
      fd_fdstat_get: () => ENOSYS,
      fd_prestat_get: () => 8,
      fd_prestat_dir_name: () => ENOSYS,
      environ_sizes_get: (count: number, size: number) => {
        const view = new DataView(getMemory().buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      clock_time_get: (_id: number, _precision: bigint, out: number) => {
        new DataView(getMemory().buffer).setBigUint64(out, BigInt(Date.now()) * 1000000n, true);
        return 0;
      },
      random_get: (ptr: number, len: number) => {
        crypto.getRandomValues(new Uint8Array(getMemory().buffer, ptr, len));
        return 0;
      },
      proc_exit: (code: number) => { throw new OzzError(`ozz runtime exited with code ${code}`); },
    },
  };
}

export class OzzRuntime {
  private constructor(private readonly x: OzzExports) {}

  /** Compiles and instantiates the runtime. Pass the wasm bytes or a URL to ozz.wasm. */
  static async create(source: BufferSource | string | URL): Promise<OzzRuntime> {
    let bytes: BufferSource;
    if (typeof source === 'string' || source instanceof URL) {
      const res = await fetch(source);
      if (!res.ok) throw new OzzError(`cannot fetch ozz.wasm (${res.status})`);
      bytes = await res.arrayBuffer();
    } else {
      bytes = source;
    }
    let memory: WebAssembly.Memory | undefined;
    const { instance } = await WebAssembly.instantiate(bytes, wasiImports(() => memory!));
    const exports = instance.exports as unknown as OzzExports;
    memory = exports.memory;
    exports._initialize?.();
    return new OzzRuntime(exports);
  }

  private withBytes<T>(data: Uint8Array, fn: (ptr: number, len: number) => T): T {
    const ptr = this.x.oz_alloc(data.byteLength);
    if (!ptr) throw new OzzError('out of memory');
    try {
      new Uint8Array(this.x.memory.buffer, ptr, data.byteLength).set(data);
      return fn(ptr, data.byteLength);
    } finally {
      this.x.oz_free(ptr);
    }
  }

  /** Loads a skeleton from .ozz bytes (output of gltf2ozz). */
  loadSkeleton(bytes: Uint8Array): OzzSkeleton {
    const handle = this.withBytes(bytes, (p, n) => this.x.oz_skeleton_load(p, n));
    if (!handle) throw new OzzError('not a valid ozz skeleton archive');
    return new OzzSkeleton(this.x, handle);
  }

  /** Loads an animation clip from .ozz bytes (output of gltf2ozz). */
  loadAnimation(bytes: Uint8Array): OzzClip {
    const handle = this.withBytes(bytes, (p, n) => this.x.oz_animation_load(p, n));
    if (!handle) throw new OzzError('not a valid ozz animation archive');
    return new OzzClip(this.x, handle);
  }

  /**
   * Blends several sampled clips on `skeleton` into one pose. Each layer samples its sampler at its own
   * time; weights are normalised by ozz. Returns model-space joint matrices (16 floats per joint).
   */
  blend(skeleton: OzzSkeleton, layers: ReadonlyArray<{ sampler: OzzSampler; timeSeconds: number; weight: number }>): Float32Array {
    if (layers.length === 0) throw new OzzError('blend needs at least one layer');
    const n = layers.length;
    const samplers = this.x.oz_alloc(n * 4);
    const times = this.x.oz_alloc(n * 4);
    const weights = this.x.oz_alloc(n * 4);
    const out = this.x.oz_alloc(skeleton.jointCount * 16 * 4);
    try {
      const mem = this.x.memory.buffer;
      const hs = new Uint32Array(mem, samplers, n);
      const ts = new Float32Array(mem, times, n);
      const ws = new Float32Array(mem, weights, n);
      layers.forEach((l, i) => {
        if (!Number.isFinite(l.timeSeconds) || !Number.isFinite(l.weight) || l.weight < 0) {
          throw new OzzError('blend layer time and weight must be finite, weight >= 0');
        }
        if (l.sampler.isDisposed) throw new OzzError('blend layer sampler is disposed');
        hs[i] = l.sampler.handle;
        ts[i] = l.timeSeconds;
        ws[i] = l.weight;
      });
      if (!this.x.oz_blend(skeleton.handle, samplers, times, weights, n, out)) throw new OzzError('ozz blending failed');
      return new Float32Array(this.x.memory.buffer, out, skeleton.jointCount * 16).slice();
    } finally {
      this.x.oz_free(samplers);
      this.x.oz_free(times);
      this.x.oz_free(weights);
      this.x.oz_free(out);
    }
  }

  /** Creates a sampler that poses `skeleton` with `clip`. Dispose it when done. */
  createSampler(skeleton: OzzSkeleton, clip: OzzClip): OzzSampler {
    const handle = this.x.oz_sampler_create(skeleton.handle, clip.handle);
    if (!handle) throw new OzzError('cannot sample: skeleton and clip do not match');
    return new OzzSampler(this.x, handle, skeleton.jointCount);
  }
}

export class OzzSkeleton {
  readonly jointCount: number;
  constructor(private readonly x: OzzExports, readonly handle: number) {
    this.jointCount = x.oz_skeleton_joint_count(handle);
  }
  dispose(): void { this.x.oz_skeleton_free(this.handle); }
}

export class OzzClip {
  readonly duration: number;
  constructor(private readonly x: OzzExports, readonly handle: number) {
    this.duration = x.oz_animation_duration(handle);
  }
  dispose(): void { this.x.oz_animation_free(this.handle); }
}

export class OzzSampler {
  private out: number;
  private disposed = false;
  constructor(private readonly x: OzzExports, readonly handle: number, readonly jointCount: number) {
    this.out = x.oz_alloc(jointCount * 16 * 4);
  }

  get isDisposed(): boolean { return this.disposed; }

  /** Model-space joint matrices (column-major, 16 floats per joint) at `timeSeconds`, wrapped to the clip. */
  sample(timeSeconds: number): Float32Array {
    if (!Number.isFinite(timeSeconds)) throw new OzzError('time must be finite');
    if (this.disposed) throw new OzzError('sampler is disposed');
    const ok = this.x.oz_sampler_sample(this.handle, timeSeconds, this.out);
    if (!ok) throw new OzzError('ozz sampling failed');
    // Copy out: the view would be invalidated if the wasm memory grows later.
    return new Float32Array(this.x.memory.buffer, this.out, this.jointCount * 16).slice();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.x.oz_sampler_free(this.handle);
    this.x.oz_free(this.out);
    this.out = 0;
  }
}
