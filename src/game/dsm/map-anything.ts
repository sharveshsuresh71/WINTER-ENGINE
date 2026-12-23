/** Typed HTTP client for a separately hosted MapAnything service. The PyTorch model is NOT run in Node. */
export interface CameraIntrinsics { fx: number; fy: number; cx: number; cy: number; width: number; height: number; }
export interface ReconstructionRequest { images: string[]; intrinsics?: CameraIntrinsics[]; poses?: number[][]; depth?: number[][]; }
export interface ReconstructionResult { points: number[][]; cameraPoses: number[][]; confidence?: number[]; metadata?: Record<string, unknown>; }

export class MapAnythingClient {
  constructor(private readonly endpoint: string, private readonly fetcher: typeof fetch = fetch) {
    if (!/^https?:\/\//.test(endpoint)) throw new Error('endpoint must be an absolute HTTP(S) URL');
  }

  async reconstruct(input: ReconstructionRequest, signal?: AbortSignal): Promise<ReconstructionResult> {
    if (!input.images.length) throw new Error('at least one image is required');
    const response = await this.fetcher(`${this.endpoint.replace(/\/$/, '')}/reconstruct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    });
    if (!response.ok) throw new Error(`MapAnything service returned ${response.status}: ${await response.text()}`);
    const data = await response.json() as ReconstructionResult;
    if (!Array.isArray(data.points) || !Array.isArray(data.cameraPoses)) throw new Error('invalid reconstruction response');
    return data;
  }
}
