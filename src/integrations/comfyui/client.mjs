// WINTER client for a ComfyUI server that runs as a separate program.
//
// This talks only to ComfyUI's HTTP API. WINTER does not start ComfyUI, bundle it, or copy any of
// its code. The server is a separate install that the user runs on their own machine.
//
// Endpoints used (see ComfyUI's comms routes): POST /prompt, GET /history/{prompt_id},
// GET /view, GET /system_stats.

export class ComfyUIError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ComfyUIError";
    Object.assign(this, details);
  }
}

export class ComfyUIClient {
  /**
   * @param {object} [options]
   * @param {string} [options.baseUrl] ComfyUI server address, e.g. http://127.0.0.1:8188
   * @param {string} [options.clientId] Identifies this client to the server
   * @param {typeof fetch} [options.fetchImpl] Injectable fetch, for tests
   * @param {number} [options.timeoutMs] Max wait for a prompt to finish
   * @param {number} [options.pollMs] Delay between history polls
   */
  constructor({
    baseUrl = "http://127.0.0.1:8188",
    clientId = globalThis.crypto.randomUUID(),
    fetchImpl = globalThis.fetch,
    timeoutMs = 600000,
    pollMs = 1000,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.clientId = clientId;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.pollMs = pollMs;
  }

  /** Returns the server's system stats. Throws if the server is not reachable. */
  async health() {
    const res = await this.#get("/system_stats");
    return res.json();
  }

  /**
   * Submits a workflow (ComfyUI API-format graph) to the queue.
   * @returns {Promise<{prompt_id: string, number: number}>}
   */
  async queuePrompt(workflow) {
    const res = await this.fetch(this.baseUrl + "/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: this.clientId }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      throw new ComfyUIError(`ComfyUI rejected the workflow: ${body.error?.message ?? res.status}`, {
        nodeErrors: body.node_errors ?? {},
      });
    }
    return { prompt_id: body.prompt_id, number: body.number };
  }

  /**
   * Polls history until the prompt finishes. Resolves with the outputs keyed by node id.
   * Throws if the prompt fails or the timeout passes.
   */
  async waitForPrompt(promptId) {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const res = await this.#get(`/history/${encodeURIComponent(promptId)}`);
      const history = await res.json();
      const entry = history[promptId];
      if (entry) {
        if (entry.status?.status_str === "error") {
          throw new ComfyUIError("ComfyUI reported an error while running the workflow", {
            messages: entry.status.messages ?? [],
          });
        }
        if (entry.status?.completed || entry.outputs) return entry.outputs ?? {};
      }
      if (Date.now() >= deadline) {
        throw new ComfyUIError(`timed out after ${this.timeoutMs} ms waiting for prompt ${promptId}`);
      }
      await new Promise(r => setTimeout(r, this.pollMs));
    }
  }

  /** Downloads one output file as bytes. */
  async fetchOutput({ filename, subfolder = "", type = "output" }) {
    const q = new URLSearchParams({ filename, subfolder, type });
    const res = await this.#get(`/view?${q}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Runs a workflow end to end and returns every image it produced.
   * @returns {Promise<Array<{filename: string, subfolder: string, type: string, bytes: Uint8Array}>>}
   */
  async runForImages(workflow) {
    const { prompt_id } = await this.queuePrompt(workflow);
    const outputs = await this.waitForPrompt(prompt_id);
    const images = [];
    for (const nodeOutput of Object.values(outputs)) {
      for (const img of nodeOutput.images ?? []) {
        images.push({ ...img, bytes: await this.fetchOutput(img) });
      }
    }
    return images;
  }

  async #get(path) {
    const res = await this.fetch(this.baseUrl + path);
    if (!res.ok) throw new ComfyUIError(`ComfyUI ${path} failed with HTTP ${res.status}`);
    return res;
  }
}
