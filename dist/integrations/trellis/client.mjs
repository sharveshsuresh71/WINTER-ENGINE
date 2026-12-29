// WINTER client for the TRELLIS.2 job worker (services/trellis/worker.py). Separate process, HTTP only.
var _TrellisClient_instances, _TrellisClient_json;
import { __classPrivateFieldGet } from "tslib";
export class TrellisError extends Error {
    constructor(message, status) {
        super(message);
        this.name = "TrellisError";
        this.status = status;
    }
}
export class TrellisClient {
    constructor({ baseUrl = "http://127.0.0.1:8766", fetchImpl = globalThis.fetch, timeoutMs = 1800000, pollMs = 2000 } = {}) {
        _TrellisClient_instances.add(this);
        this.baseUrl = baseUrl.replace(/\/+$/, "");
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
        this.pollMs = pollMs;
    }
    async health() {
        return __classPrivateFieldGet(this, _TrellisClient_instances, "m", _TrellisClient_json).call(this, await this.fetch(this.baseUrl + "/health"));
    }
    /** Queues an image-to-3D job. image: Uint8Array or ArrayBuffer of PNG or JPEG bytes. Returns the job id. */
    async submit({ image, seed = 42 }) {
        const bytes = image instanceof ArrayBuffer ? new Uint8Array(image) : image;
        const res = await this.fetch(this.baseUrl + "/jobs", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ image: Buffer.from(bytes).toString("base64"), seed }),
        });
        return (await __classPrivateFieldGet(this, _TrellisClient_instances, "m", _TrellisClient_json).call(this, res)).id;
    }
    async wait(id) {
        const deadline = Date.now() + this.timeoutMs;
        for (;;) {
            const job = await __classPrivateFieldGet(this, _TrellisClient_instances, "m", _TrellisClient_json).call(this, await this.fetch(`${this.baseUrl}/jobs/${id}`));
            if (job.status === "done")
                return job;
            if (job.status === "failed")
                throw new TrellisError(`3D generation failed: ${job.error}`);
            if (Date.now() >= deadline)
                throw new TrellisError(`timed out waiting for job ${id}`);
            await new Promise(r => setTimeout(r, this.pollMs));
        }
    }
    /** Returns the GLB bytes for a finished job. */
    async model(id) {
        const res = await this.fetch(`${this.baseUrl}/jobs/${id}/model`);
        if (!res.ok)
            throw new TrellisError(`model fetch failed with HTTP ${res.status}`, res.status);
        return new Uint8Array(await res.arrayBuffer());
    }
    /** Submits, waits, and returns GLB bytes. */
    async generate(options) {
        const id = await this.submit(options);
        await this.wait(id);
        return this.model(id);
    }
}
_TrellisClient_instances = new WeakSet(), _TrellisClient_json = async function _TrellisClient_json(res) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
        throw new TrellisError(body.error ?? `HTTP ${res.status}`, res.status);
    return body;
};
