// Resource lifecycle: load once, cache by key, reference-count, release at zero,
// and surface load errors instead of silently returning nothing.
export class ResourceManager {
  constructor() {
    this.entries = new Map(); // key -> { promise, value, refs, error }
  }
  async acquire(key, loader) {
    let e = this.entries.get(key);
    if (!e) {
      e = { refs: 0, value: undefined, error: null, promise: null };
      e.promise = Promise.resolve()
        .then(() => loader(key))
        .then(v => { e.value = v; return v; }, err => {
          e.error = err;
          this.entries.delete(key);
          throw new Error(`Failed to load "${key}": ${err.message}`);
        });
      this.entries.set(key, e);
    }
    e.refs++;
    return e.promise;
  }
  release(key, dispose = () => {}) {
    const e = this.entries.get(key);
    if (!e) return false;
    e.refs--;
    if (e.refs <= 0) {
      if (e.value !== undefined) dispose(e.value);
      this.entries.delete(key);
      return true;
    }
    return false;
  }
  has(key) { return this.entries.has(key); }
  size() { return this.entries.size; }
}
