// One tool registry for every AI client (CLI agent, local models, MCP, remote ChatGPT, the desktop
// editor and the Electron backend). One permission model, one approval path, one operation history
// with undo/redo, and optimistic concurrency so two clients cannot overwrite each other silently.
// No host I/O here: the host supplies persistence and approval, so the same code runs in Node, the
// CLI, the Electron backend and the editor UI (this file has no Node-only imports).
function fail(code, message) {
    return { ok: false, error: { code, message } };
}
function isThenable(v) {
    return !!v && (typeof v === "object" || typeof v === "function") && typeof v.then === "function";
}
/**
 * Holds the scene, its version and its history. Commits are checked against the version the caller
 * read; a stale write is refused. If persisting fails, the scene is restored before the error is thrown.
 */
export class SceneStore {
    constructor(initial, persist, initialVersion = 1) {
        this.persist = persist;
        this.past = [];
        this.future = [];
        this.doc = clone(initial);
        this.ver = Number.isInteger(initialVersion) && initialVersion > 0 ? initialVersion : 1;
    }
    get version() { return this.ver; }
    read() { return { scene: clone(this.doc), version: this.ver }; }
    historyLength() { return this.past.length; }
    canUndo() { return this.past.length > 0; }
    canRedo() { return this.future.length > 0; }
    async commit(next, expectedVersion, item) {
        if (expectedVersion !== this.ver) {
            throw Object.assign(new Error(`scene changed (version ${expectedVersion} -> ${this.ver}); read it again and retry`), { code: "conflict" });
        }
        const before = this.doc;
        const after = clone(next);
        this.doc = after;
        try {
            if (this.persist)
                await this.persist(clone(this.doc), { kind: "commit", ...item, version: expectedVersion });
        }
        catch (err) {
            this.doc = before; // rollback: nothing changed on failure
            throw Object.assign(new Error(`could not save: ${err.message}`), { code: "persist_failed" });
        }
        this.past.push({ before: clone(before), after: clone(after), client: item.client, tool: item.tool, resources: [...item.resources], opHash: item.opHash });
        this.future = [];
        this.ver++;
        return this.ver;
    }
    /** Synchronous commit for hosts with a synchronous store and approver (Electron backend, tests). */
    commitSync(next, expectedVersion, item) {
        if (expectedVersion !== this.ver) {
            throw Object.assign(new Error(`scene changed (version ${expectedVersion} -> ${this.ver}); read it again and retry`), { code: "conflict" });
        }
        const before = this.doc;
        const after = clone(next);
        this.doc = after;
        try {
            if (this.persist) {
                const r = this.persist(clone(this.doc), { kind: "commit", ...item, version: expectedVersion });
                if (isThenable(r))
                    throw new Error("asynchronous persist cannot be used from a synchronous call");
            }
        }
        catch (err) {
            this.doc = before;
            const already = err?.code === "persist_failed";
            throw Object.assign(new Error(already ? err.message : `could not save: ${err.message}`), { code: "persist_failed" });
        }
        this.past.push({ before: clone(before), after: clone(after), client: item.client, tool: item.tool, resources: [...item.resources], opHash: item.opHash });
        this.future = [];
        this.ver++;
        return this.ver;
    }
    /** Undoes the most recent committed change, whichever client made it. */
    async undo() {
        const item = this.past.pop();
        if (!item)
            return null;
        const current = this.doc;
        this.doc = clone(item.before);
        try {
            if (this.persist)
                await this.persist(clone(this.doc), { kind: "undo", client: item.client, tool: item.tool, resources: item.resources, opHash: item.opHash, version: this.ver });
        }
        catch (err) {
            this.doc = current;
            this.past.push(item);
            throw Object.assign(new Error(`could not save undo: ${err.message}`), { code: "persist_failed" });
        }
        this.future.push(item);
        this.ver++;
        return { undone: item };
    }
    undoSync() {
        const item = this.past.pop();
        if (!item)
            return null;
        const current = this.doc;
        this.doc = clone(item.before);
        try {
            if (this.persist) {
                const r = this.persist(clone(this.doc), { kind: "undo", client: item.client, tool: item.tool, resources: item.resources, opHash: item.opHash, version: this.ver });
                if (isThenable(r))
                    throw new Error("asynchronous persist cannot be used from a synchronous call");
            }
        }
        catch (err) {
            this.doc = current;
            this.past.push(item);
            throw Object.assign(new Error(`could not save undo: ${err.message}`), { code: "persist_failed" });
        }
        this.future.push(item);
        this.ver++;
        return { undone: item };
    }
    /** Re-applies the most recently undone change. */
    async redo() {
        const item = this.future.pop();
        if (!item)
            return null;
        const current = this.doc;
        this.doc = clone(item.after);
        try {
            if (this.persist)
                await this.persist(clone(this.doc), { kind: "redo", client: item.client, tool: item.tool, resources: item.resources, opHash: item.opHash, version: this.ver });
        }
        catch (err) {
            this.doc = current;
            this.future.push(item);
            throw Object.assign(new Error(`could not save redo: ${err.message}`), { code: "persist_failed" });
        }
        this.past.push(item);
        this.ver++;
        return { redone: item };
    }
    redoSync() {
        const item = this.future.pop();
        if (!item)
            return null;
        const current = this.doc;
        this.doc = clone(item.after);
        try {
            if (this.persist) {
                const r = this.persist(clone(this.doc), { kind: "redo", client: item.client, tool: item.tool, resources: item.resources, opHash: item.opHash, version: this.ver });
                if (isThenable(r))
                    throw new Error("asynchronous persist cannot be used from a synchronous call");
            }
        }
        catch (err) {
            this.doc = current;
            this.future.push(item);
            throw Object.assign(new Error(`could not save redo: ${err.message}`), { code: "persist_failed" });
        }
        this.past.push(item);
        this.ver++;
        return { redone: item };
    }
    /**
     * Replaces the working document without recording history or persisting it. The editor calls this
     * when the user edits or redoes outside the registry, so later AI plans see the new scene and stale
     * plans are refused with a version conflict.
     */
    adopt(doc) {
        this.doc = clone(doc);
        this.ver++;
        return this.ver;
    }
}
export class ToolRegistry {
    constructor(store, approve, live, auditSink) {
        this.store = store;
        this.approve = approve;
        this.live = live;
        this.auditSink = auditSink;
        this.tools = new Map();
        this.log = [];
        this.seq = 0;
    }
    register(tool) {
        if (this.tools.has(tool.name))
            throw new Error(`tool "${tool.name}" is already registered`);
        if (tool.kind === "write" && !tool.plan && tool.sceneChange !== false)
            throw new Error(`write tool "${tool.name}" needs a plan()`);
        if (tool.kind === "write" && tool.sceneChange === false && !tool.effect)
            throw new Error(`external write tool "${tool.name}" needs an effect()`);
        if (tool.kind === "read" && !tool.run)
            throw new Error(`read tool "${tool.name}" needs a run()`);
        this.tools.set(tool.name, tool);
    }
    /** Tools this client may see. Remote clients see only read tools. */
    list(client) {
        return [...this.tools.values()]
            .filter((t) => client.scopes.includes(t.kind))
            .map((t) => ({ name: t.name, kind: t.kind, ...(t.description ? { description: t.description } : {}) }));
    }
    has(name) { return this.tools.has(name); }
    def(name) { return this.tools.get(name); }
    audit() { return this.log.slice(); }
    get liveRuntime() { return this.live; }
    setLiveRuntime(live) { this.live = live; }
    /** Current scene and version, for builders and hosts that need to inspect state between calls. */
    read() { return this.store.read(); }
    async call(client, name, input) {
        const tool = this.tools.get(name);
        if (!tool)
            return this.finish(client, name, [], fail("unknown_tool", `no tool named ${name}`));
        if (!client.scopes.includes(tool.kind)) {
            return this.finish(client, name, [], fail("denied", `client ${client.id} may not use ${tool.kind} tool ${name}`));
        }
        let parsed;
        try {
            parsed = tool.parse(input);
        }
        catch (err) {
            return this.finish(client, name, [], fail("invalid_input", err.message));
        }
        if (tool.kind === "read") {
            try {
                const { scene, version } = this.store.read();
                const data = await tool.run(parsed, { scene, live: this.live });
                return this.finish(client, name, [], { ok: true, data, version });
            }
            catch (err) {
                return this.finish(client, name, [], fail("failed", err.message));
            }
        }
        // External write (file operations, runtime control): no scene plan, approval still applies.
        if (tool.sceneChange === false) {
            const { scene, version } = this.store.read();
            const opHash = operationHash(name, parsed, scene, version);
            if (!client.autoApprove) {
                let ok;
                try {
                    ok = await this.approve({ client: client.id, tool: name, resources: [name], summary: tool.description ?? `${name}`, version, opHash });
                }
                catch (err) {
                    return this.finish(client, name, [], fail("failed", err.message));
                }
                if (!ok)
                    return this.finish(client, name, [], fail("not_approved", `the action ${name} was not approved`));
            }
            try {
                const data = await tool.effect(parsed, { scene, live: this.live });
                return this.finish(client, name, [name], { ok: true, data: data ?? { done: true }, version });
            }
            catch (err) {
                const code = mapErrorCode(err);
                return this.finish(client, name, [name], fail(code, err.message));
            }
        }
        // Write path: plan against the version read now, ask for approval, then commit only if the scene is unchanged.
        const { scene, version } = this.store.read();
        let plan;
        try {
            plan = tool.plan(parsed, scene, this.live);
        }
        catch (err) {
            return this.finish(client, name, [], fail("invalid_input", err.message));
        }
        const opHash = operationHash(name, parsed, plan.next, version);
        if (!client.autoApprove) {
            let ok;
            try {
                ok = await this.approve({ client: client.id, tool: name, resources: plan.resources, summary: plan.summary, version, opHash });
            }
            catch (err) {
                return this.finish(client, name, plan.resources, fail("failed", err.message));
            }
            if (!ok)
                return this.finish(client, name, plan.resources, fail("not_approved", `the change to ${plan.resources.join(", ")} was not approved`));
        }
        try {
            const newVersion = await this.store.commit(plan.next, version, { client: client.id, tool: name, resources: plan.resources, opHash });
            const effect = tool.effect ? await tool.effect(parsed, { scene: clone(plan.next), live: this.live }) : undefined;
            const data = effect !== undefined ? { summary: plan.summary, result: effect } : { summary: plan.summary };
            return this.finish(client, name, plan.resources, { ok: true, data, version: newVersion });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, name, plan.resources, fail(code, err.message));
        }
    }
    /**
     * Synchronous variant for hosts with synchronous approval and persistence (Electron backend legacy
     * sync API). Async approvers, persisters or effects are rejected with a clear error code.
     */
    callSync(client, name, input) {
        const tool = this.tools.get(name);
        if (!tool)
            return this.finish(client, name, [], fail("unknown_tool", `no tool named ${name}`));
        if (!client.scopes.includes(tool.kind)) {
            return this.finish(client, name, [], fail("denied", `client ${client.id} may not use ${tool.kind} tool ${name}`));
        }
        let parsed;
        try {
            parsed = tool.parse(input);
        }
        catch (err) {
            return this.finish(client, name, [], fail("invalid_input", err.message));
        }
        if (tool.kind === "read") {
            try {
                const { scene, version } = this.store.read();
                const data = tool.run(parsed, { scene, live: this.live });
                if (isThenable(data))
                    throw new Error("asynchronous tool cannot be used from a synchronous call");
                return this.finish(client, name, [], { ok: true, data, version });
            }
            catch (err) {
                return this.finish(client, name, [], fail("failed", err.message));
            }
        }
        if (tool.sceneChange === false) {
            const { scene, version } = this.store.read();
            const opHash = operationHash(name, parsed, scene, version);
            if (!client.autoApprove) {
                let ok;
                try {
                    ok = this.approve({ client: client.id, tool: name, resources: [name], summary: tool.description ?? `${name}`, version, opHash });
                }
                catch (err) {
                    return this.finish(client, name, [], fail("failed", err.message));
                }
                if (isThenable(ok))
                    return this.finish(client, name, [name], fail("failed", "asynchronous approval cannot be used from a synchronous call"));
                if (!ok)
                    return this.finish(client, name, [name], fail("not_approved", `the action ${name} was not approved`));
            }
            try {
                const data = tool.effect(parsed, { scene, live: this.live });
                if (isThenable(data))
                    throw new Error("asynchronous effect cannot be used from a synchronous call");
                return this.finish(client, name, [name], { ok: true, data: data ?? { done: true }, version });
            }
            catch (err) {
                const code = mapErrorCode(err);
                return this.finish(client, name, [name], fail(code, err.message));
            }
        }
        const { scene, version } = this.store.read();
        let plan;
        try {
            plan = tool.plan(parsed, scene, this.live);
        }
        catch (err) {
            return this.finish(client, name, [], fail("invalid_input", err.message));
        }
        const opHash = operationHash(name, parsed, plan.next, version);
        if (!client.autoApprove) {
            let ok;
            try {
                ok = this.approve({ client: client.id, tool: name, resources: plan.resources, summary: plan.summary, version, opHash });
            }
            catch (err) {
                return this.finish(client, name, plan.resources, fail("failed", err.message));
            }
            if (isThenable(ok))
                return this.finish(client, name, plan.resources, fail("failed", "asynchronous approval cannot be used from a synchronous call"));
            if (!ok)
                return this.finish(client, name, plan.resources, fail("not_approved", `the change to ${plan.resources.join(", ")} was not approved`));
        }
        try {
            const newVersion = this.store.commitSync(plan.next, version, { client: client.id, tool: name, resources: plan.resources, opHash });
            const effect = tool.effect ? tool.effect(parsed, { scene: clone(plan.next), live: this.live }) : undefined;
            if (isThenable(effect))
                throw new Error("asynchronous effect cannot be used from a synchronous call");
            const data = effect !== undefined ? { summary: plan.summary, result: effect } : { summary: plan.summary };
            return this.finish(client, name, plan.resources, { ok: true, data, version: newVersion });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, name, plan.resources, fail(code, err.message));
        }
    }
    /** Undo the last committed change from any client. Recorded in the same history. */
    async undo(client) {
        if (!client.scopes.includes("write")) {
            return this.finish(client, "undo", [], fail("denied", "undo needs write access"));
        }
        try {
            const r = await this.store.undo();
            if (!r)
                return this.finish(client, "undo", [], fail("failed", "nothing to undo"));
            return this.finish(client, "undo", r.undone.resources, { ok: true, data: { undid: r.undone.tool, by: r.undone.client }, version: this.store.version });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, "undo", [], fail(code, err.message));
        }
    }
    undoSync(client) {
        if (!client.scopes.includes("write")) {
            return this.finish(client, "undo", [], fail("denied", "undo needs write access"));
        }
        try {
            const r = this.store.undoSync();
            if (!r)
                return this.finish(client, "undo", [], fail("failed", "nothing to undo"));
            return this.finish(client, "undo", r.undone.resources, { ok: true, data: { undid: r.undone.tool, by: r.undone.client }, version: this.store.version });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, "undo", [], fail(code, err.message));
        }
    }
    async redo(client) {
        if (!client.scopes.includes("write")) {
            return this.finish(client, "redo", [], fail("denied", "redo needs write access"));
        }
        try {
            const r = await this.store.redo();
            if (!r)
                return this.finish(client, "redo", [], fail("failed", "nothing to redo"));
            return this.finish(client, "redo", r.redone.resources, { ok: true, data: { redid: r.redone.tool, by: r.redone.client }, version: this.store.version });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, "redo", [], fail(code, err.message));
        }
    }
    redoSync(client) {
        if (!client.scopes.includes("write")) {
            return this.finish(client, "redo", [], fail("denied", "redo needs write access"));
        }
        try {
            const r = this.store.redoSync();
            if (!r)
                return this.finish(client, "redo", [], fail("failed", "nothing to redo"));
            return this.finish(client, "redo", r.redone.resources, { ok: true, data: { redid: r.redone.tool, by: r.redone.client }, version: this.store.version });
        }
        catch (err) {
            const code = mapErrorCode(err);
            return this.finish(client, "redo", [], fail(code, err.message));
        }
    }
    finish(client, tool, resources, r) {
        const entry = {
            seq: ++this.seq, client: client.id, tool, ok: r.ok, resources, version: this.store.version,
            error: r.error?.message,
        };
        this.log.push(entry);
        if (this.log.length > 1000)
            this.log.splice(0, this.log.length - 1000);
        if (this.auditSink) {
            try {
                this.auditSink.audit(entry);
            }
            catch { /* an audit sink failure must not crash the tool call */ }
        }
        return { ...r, version: r.version ?? this.store.version };
    }
}
function mapErrorCode(err) {
    const code = err?.code;
    const known = ["denied", "unknown_tool", "invalid_input", "not_approved", "conflict", "persist_failed", "failed"];
    return known.includes(code) ? code : "failed";
}
export function clone(v) { return JSON.parse(JSON.stringify(v)); }
/** Stable hash of one operation: the tool, its validated input, the planned scene and the base version. */
export function operationHash(tool, input, next, version) {
    return sha256Hex(JSON.stringify({ tool, input, next, version }));
}
// ---- Browser-safe SHA-256 (no node:crypto, so the same registry runs in the editor renderer) ----
const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function utf8Bytes(text) {
    const out = [];
    for (let i = 0; i < text.length; i++) {
        let c = text.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
            const d = text.charCodeAt(i + 1);
            if (d >= 0xdc00 && d <= 0xdfff) {
                c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
                i++;
            }
        }
        if (c < 0x80)
            out.push(c);
        else if (c < 0x800)
            out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000)
            out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else
            out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
}
/** Plain SHA-256 of a string's UTF-8 bytes, as lowercase hex. */
export function sha256Hex(text) {
    const bytes = utf8Bytes(text);
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56)
        bytes.push(0);
    // 64-bit big-endian length (high word first).
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
        for (let i = 0; i < 16; i++) {
            const j = off + i * 4;
            w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
        }
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15], b = w[i - 2];
            const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
            const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let i = 0; i < 64; i++) {
            const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            const ch = (e & f) ^ (~e & g);
            const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            hh = g;
            g = f;
            f = e;
            e = (d + t1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) >>> 0;
        }
        h[0] = (h[0] + a) >>> 0;
        h[1] = (h[1] + b) >>> 0;
        h[2] = (h[2] + c) >>> 0;
        h[3] = (h[3] + d) >>> 0;
        h[4] = (h[4] + e) >>> 0;
        h[5] = (h[5] + f) >>> 0;
        h[6] = (h[6] + g) >>> 0;
        h[7] = (h[7] + hh) >>> 0;
    }
    return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}
