// WINTER client for the ACE-Step 1.5 API server. The server runs as a separate program; WINTER
// talks to it only over HTTP. Endpoints (from ACE-Step's API docs):
//   POST /release_task   submit a task            -> data.task_id
//   POST /query_result   poll {task_id_list}      -> data[] with status 0 (running), 1 (done), 2 (failed)
//                        on success data[].result is a JSON string listing {file: "/v1/audio?path=..."}
//   GET  /v1/audio?path= download a generated file
var _ACEStepClient_instances, _ACEStepClient_submit, _ACEStepClient_wait, _ACEStepClient_download, _ACEStepClient_headers, _ACEStepClient_json;
import { __classPrivateFieldGet } from "tslib";
export class ACEStepError extends Error {
    constructor(message, details = {}) {
        super(message);
        this.name = "ACEStepError";
        Object.assign(this, details);
    }
}
export class ACEStepClient {
    constructor({ baseUrl = "http://127.0.0.1:8001", apiKey, fetchImpl = globalThis.fetch, timeoutMs = 900000, pollMs = 2000 } = {}) {
        _ACEStepClient_instances.add(this);
        this.baseUrl = baseUrl.replace(/\/+$/, "");
        this.apiKey = apiKey;
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
        this.pollMs = pollMs;
    }
    /**
     * Generates music. Returns { audio: Uint8Array, format, file, seed }.
     * @param {object} o
     * @param {string} o.prompt   style or description, e.g. "lo-fi piano, calm"
     * @param {string} [o.lyrics] optional lyrics
     * @param {number} [o.duration] seconds, 10 to 600
     * @param {string} [o.format] "mp3" (default), "wav", ...
     * @param {number} [o.seed]   fixed seed for repeatable output
     */
    async generate({ prompt, lyrics = "", duration, format = "mp3", seed }) {
        if (typeof prompt !== "string" || !prompt.trim())
            throw new ACEStepError("prompt is required");
        const body = {
            prompt,
            lyrics,
            audio_format: format,
            batch_size: 1,
            ...(duration !== undefined ? { audio_duration: duration } : {}),
            ...(seed !== undefined ? { use_random_seed: false, seed } : {}),
        };
        const taskId = await __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_submit).call(this, body);
        const result = await __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_wait).call(this, taskId);
        const file = result.file;
        const audio = await __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_download).call(this, file);
        return { audio, format, file, seed: result.seed_value ?? seed ?? null };
    }
}
_ACEStepClient_instances = new WeakSet(), _ACEStepClient_submit = async function _ACEStepClient_submit(body) {
    const res = await this.fetch(this.baseUrl + "/release_task", {
        method: "POST",
        headers: __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_headers).call(this, { "content-type": "application/json" }),
        body: JSON.stringify(body),
    });
    const json = await __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_json).call(this, res);
    const id = json.data?.task_id;
    if (!id)
        throw new ACEStepError("server did not return a task id", { response: json });
    return id;
}, _ACEStepClient_wait = async function _ACEStepClient_wait(taskId) {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
        const res = await this.fetch(this.baseUrl + "/query_result", {
            method: "POST",
            headers: __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_headers).call(this, { "content-type": "application/json" }),
            body: JSON.stringify({ task_id_list: [taskId] }),
        });
        const item = (await __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_json).call(this, res)).data?.[0];
        if (item?.status === 1) {
            const items = typeof item.result === "string" ? JSON.parse(item.result) : item.result;
            const first = items?.[0];
            if (!first?.file)
                throw new ACEStepError("task finished but returned no audio file", { taskId });
            return first;
        }
        if (item?.status === 2)
            throw new ACEStepError(`ACE-Step task failed: ${item.error ?? "unknown error"}`, { taskId });
        if (Date.now() >= deadline)
            throw new ACEStepError(`timed out waiting for task ${taskId}`, { taskId });
        await new Promise(r => setTimeout(r, this.pollMs));
    }
}, _ACEStepClient_download = async function _ACEStepClient_download(file) {
    // `file` is the server's relative URL, e.g. "/v1/audio?path=%2Ftmp%2F...mp3"
    const res = await this.fetch(this.baseUrl + file, { headers: __classPrivateFieldGet(this, _ACEStepClient_instances, "m", _ACEStepClient_headers).call(this) });
    if (!res.ok)
        throw new ACEStepError(`audio download failed with HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
}, _ACEStepClient_headers = function _ACEStepClient_headers(extra = {}) {
    return this.apiKey ? { ...extra, authorization: `Bearer ${this.apiKey}` } : extra;
}, _ACEStepClient_json = async function _ACEStepClient_json(res) {
    const json = await res.json().catch(() => ({}));
    if (!res.ok)
        throw new ACEStepError(json.error ?? `HTTP ${res.status}`, { status: res.status });
    return json;
};
