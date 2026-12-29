export class ResourceManager {
    constructor() {
        this.entries = new Map();
    }
    async acquire(key, loader) {
        let e = this.entries.get(key);
        if (!e) {
            const entry = { refs: 0, value: undefined, error: null, promise: null };
            entry.promise = Promise.resolve()
                .then(() => loader(key))
                .then(v => {
                entry.value = v;
                return v;
            }, err => {
                entry.error = err;
                this.entries.delete(key);
                throw new Error(`Failed to load "${key}": ${err.message}`);
            });
            this.entries.set(key, entry);
            e = entry;
        }
        e.refs++;
        return e.promise;
    }
    release(key, dispose = () => { }) {
        const e = this.entries.get(key);
        if (!e)
            return false;
        e.refs--;
        if (e.refs <= 0) {
            if (e.value !== undefined)
                dispose(e.value);
            this.entries.delete(key);
            return true;
        }
        return false;
    }
    has(key) {
        return this.entries.has(key);
    }
    size() {
        return this.entries.size;
    }
}
