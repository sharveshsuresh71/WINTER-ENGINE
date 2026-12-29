export class OzzError extends Error {
}
/** Minimal WASI preview1 imports. Enough for the runtime (no files, no console, no clock use). */
function wasiImports(getMemory) {
    const ENOSYS = 52;
    return {
        wasi_snapshot_preview1: {
            fd_write: (_fd, iovs, iovsLen, nwritten) => {
                const view = new DataView(getMemory().buffer);
                view.setUint32(nwritten, 0, true);
                void iovs;
                void iovsLen;
                return 0;
            },
            fd_close: () => 0,
            fd_seek: () => ENOSYS,
            fd_read: () => ENOSYS,
            fd_fdstat_get: () => ENOSYS,
            fd_prestat_get: () => 8,
            fd_prestat_dir_name: () => ENOSYS,
            environ_sizes_get: (count, size) => {
                const view = new DataView(getMemory().buffer);
                view.setUint32(count, 0, true);
                view.setUint32(size, 0, true);
                return 0;
            },
            environ_get: () => 0,
            clock_time_get: (_id, _precision, out) => {
                new DataView(getMemory().buffer).setBigUint64(out, BigInt(Date.now()) * 1000000n, true);
                return 0;
            },
            random_get: (ptr, len) => {
                crypto.getRandomValues(new Uint8Array(getMemory().buffer, ptr, len));
                return 0;
            },
            proc_exit: (code) => { throw new OzzError(`ozz runtime exited with code ${code}`); },
        },
    };
}
export class OzzRuntime {
    constructor(x) {
        this.x = x;
    }
    /** Compiles and instantiates the runtime. Pass the wasm bytes or a URL to ozz.wasm. */
    static async create(source) {
        let bytes;
        if (typeof source === 'string' || source instanceof URL) {
            const res = await fetch(source);
            if (!res.ok)
                throw new OzzError(`cannot fetch ozz.wasm (${res.status})`);
            bytes = await res.arrayBuffer();
        }
        else {
            bytes = source;
        }
        let memory;
        const { instance } = await WebAssembly.instantiate(bytes, wasiImports(() => memory));
        const exports = instance.exports;
        memory = exports.memory;
        exports._initialize?.();
        return new OzzRuntime(exports);
    }
    withBytes(data, fn) {
        const ptr = this.x.oz_alloc(data.byteLength);
        if (!ptr)
            throw new OzzError('out of memory');
        try {
            new Uint8Array(this.x.memory.buffer, ptr, data.byteLength).set(data);
            return fn(ptr, data.byteLength);
        }
        finally {
            this.x.oz_free(ptr);
        }
    }
    /** Loads a skeleton from .ozz bytes (output of gltf2ozz). */
    loadSkeleton(bytes) {
        const handle = this.withBytes(bytes, (p, n) => this.x.oz_skeleton_load(p, n));
        if (!handle)
            throw new OzzError('not a valid ozz skeleton archive');
        return new OzzSkeleton(this.x, handle);
    }
    /** Loads an animation clip from .ozz bytes (output of gltf2ozz). */
    loadAnimation(bytes) {
        const handle = this.withBytes(bytes, (p, n) => this.x.oz_animation_load(p, n));
        if (!handle)
            throw new OzzError('not a valid ozz animation archive');
        return new OzzClip(this.x, handle);
    }
    /**
     * Blends several sampled clips on `skeleton` into one pose. Each layer samples its sampler at its own
     * time; weights are normalised by ozz. Returns model-space joint matrices (16 floats per joint).
     */
    blend(skeleton, layers) {
        if (layers.length === 0)
            throw new OzzError('blend needs at least one layer');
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
                if (l.sampler.isDisposed)
                    throw new OzzError('blend layer sampler is disposed');
                hs[i] = l.sampler.handle;
                ts[i] = l.timeSeconds;
                ws[i] = l.weight;
            });
            if (!this.x.oz_blend(skeleton.handle, samplers, times, weights, n, out))
                throw new OzzError('ozz blending failed');
            return new Float32Array(this.x.memory.buffer, out, skeleton.jointCount * 16).slice();
        }
        finally {
            this.x.oz_free(samplers);
            this.x.oz_free(times);
            this.x.oz_free(weights);
            this.x.oz_free(out);
        }
    }
    /** Creates a sampler that poses `skeleton` with `clip`. Dispose it when done. */
    createSampler(skeleton, clip) {
        const handle = this.x.oz_sampler_create(skeleton.handle, clip.handle);
        if (!handle)
            throw new OzzError('cannot sample: skeleton and clip do not match');
        return new OzzSampler(this.x, handle, skeleton.jointCount);
    }
}
export class OzzSkeleton {
    constructor(x, handle) {
        this.x = x;
        this.handle = handle;
        this.jointCount = x.oz_skeleton_joint_count(handle);
    }
    dispose() { this.x.oz_skeleton_free(this.handle); }
}
export class OzzClip {
    constructor(x, handle) {
        this.x = x;
        this.handle = handle;
        this.duration = x.oz_animation_duration(handle);
    }
    dispose() { this.x.oz_animation_free(this.handle); }
}
export class OzzSampler {
    constructor(x, handle, jointCount) {
        this.x = x;
        this.handle = handle;
        this.jointCount = jointCount;
        this.disposed = false;
        this.out = x.oz_alloc(jointCount * 16 * 4);
    }
    get isDisposed() { return this.disposed; }
    /** Model-space joint matrices (column-major, 16 floats per joint) at `timeSeconds`, wrapped to the clip. */
    sample(timeSeconds) {
        if (!Number.isFinite(timeSeconds))
            throw new OzzError('time must be finite');
        if (this.disposed)
            throw new OzzError('sampler is disposed');
        const ok = this.x.oz_sampler_sample(this.handle, timeSeconds, this.out);
        if (!ok)
            throw new OzzError('ozz sampling failed');
        // Copy out: the view would be invalidated if the wasm memory grows later.
        return new Float32Array(this.x.memory.buffer, this.out, this.jointCount * 16).slice();
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        this.x.oz_sampler_free(this.handle);
        this.x.oz_free(this.out);
        this.out = 0;
    }
}
