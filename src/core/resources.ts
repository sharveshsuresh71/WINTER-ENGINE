// Resource lifecycle: load once, cache by key, reference-count, release at zero,
// and surface load errors instead of silently returning nothing.
interface Entry<T> {
  refs: number;
  value: T | undefined;
  error: unknown;
  promise: Promise<T> | null;
}

export class ResourceManager {
  entries = new Map<string, Entry<any>>();

  async acquire<T>(key: string, loader: (key: string) => Promise<T> | T): Promise<T> {
    let e = this.entries.get(key) as Entry<T> | undefined;
    if (!e) {
      const entry: Entry<T> = { refs: 0, value: undefined, error: null, promise: null };
      entry.promise = Promise.resolve()
        .then(() => loader(key))
        .then(
          v => {
            entry.value = v;
            return v;
          },
          err => {
            entry.error = err;
            this.entries.delete(key);
            throw new Error(`Failed to load "${key}": ${(err as Error).message}`);
          },
        );
      this.entries.set(key, entry);
      e = entry;
    }
    e.refs++;
    return e.promise as Promise<T>;
  }

  release<T>(key: string, dispose: (value: T) => void = () => {}): boolean {
    const e = this.entries.get(key) as Entry<T> | undefined;
    if (!e) return false;
    e.refs--;
    if (e.refs <= 0) {
      if (e.value !== undefined) dispose(e.value);
      this.entries.delete(key);
      return true;
    }
    return false;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  size(): number {
    return this.entries.size;
  }
}
