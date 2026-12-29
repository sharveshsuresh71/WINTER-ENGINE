// WINTER client for the Chatterbox job worker (services/chatterbox/worker.py).
// The worker runs as a separate process and is reached only over HTTP.
var _ChatterboxClient_instances, _ChatterboxClient_json;
import { __classPrivateFieldGet } from "tslib";
export class ChatterboxError extends Error {
    constructor(message, status) {
        super(message);
        this.name = "ChatterboxError";
        this.status = status;
    }
}
export class ChatterboxClient {
    constructor({ baseUrl = "http://127.0.0.1:8765", fetchImpl = globalThis.fetch, timeoutMs = 600000, pollMs = 500 } = {}) {
        _ChatterboxClient_instances.add(this);
        this.baseUrl = baseUrl.replace(/\/+$/, "");
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
        this.pollMs = pollMs;
    }
    async health() {
        return __classPrivateFieldGet(this, _ChatterboxClient_instances, "m", _ChatterboxClient_json).call(this, await this.fetch(this.baseUrl + "/health"));
    }
    /** Queues a synthesis job. Returns the job id. */
    async submit({ text, voicePrompt, exaggeration } = {}) {
        const res = await this.fetch(this.baseUrl + "/jobs", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text, voicePrompt, exaggeration }),
        });
        return (await __classPrivateFieldGet(this, _ChatterboxClient_instances, "m", _ChatterboxClient_json).call(this, res)).id;
    }
    /** Waits until the job is done or failed. Throws if it failed or the timeout passes. */
    async wait(id) {
        const deadline = Date.now() + this.timeoutMs;
        for (;;) {
            const job = await __classPrivateFieldGet(this, _ChatterboxClient_instances, "m", _ChatterboxClient_json).call(this, await this.fetch(`${this.baseUrl}/jobs/${id}`));
            if (job.status === "done")
                return job;
            if (job.status === "failed")
                throw new ChatterboxError(`synthesis failed: ${job.error}`);
            if (Date.now() >= deadline)
                throw new ChatterboxError(`timed out waiting for job ${id}`);
            await new Promise(r => setTimeout(r, this.pollMs));
        }
    }
    /** Returns the WAV bytes for a finished job. */
    async audio(id) {
        const res = await this.fetch(`${this.baseUrl}/jobs/${id}/audio`);
        if (!res.ok)
            throw new ChatterboxError(`audio fetch failed with HTTP ${res.status}`, res.status);
        return new Uint8Array(await res.arrayBuffer());
    }
    /** Submits, waits, and returns WAV bytes. */
    async synthesize(options) {
        const id = await this.submit(options);
        await this.wait(id);
        return this.audio(id);
    }
}
_ChatterboxClient_instances = new WeakSet(), _ChatterboxClient_json = async function _ChatterboxClient_json(res) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
        throw new ChatterboxError(body.error ?? `HTTP ${res.status}`, res.status);
    return body;
};
