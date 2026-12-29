/** Typed HTTP client for a separately hosted MapAnything service. The PyTorch model is NOT run in Node. */
export interface CameraIntrinsics {
    fx: number;
    fy: number;
    cx: number;
    cy: number;
    width: number;
    height: number;
}
export interface ReconstructionRequest {
    images: string[];
    intrinsics?: CameraIntrinsics[];
    poses?: number[][];
    depth?: number[][];
}
export interface ReconstructionResult {
    points: number[][];
    cameraPoses: number[][];
    confidence?: number[];
    metadata?: Record<string, unknown>;
}
export declare class MapAnythingClient {
    private readonly endpoint;
    private readonly fetcher;
    constructor(endpoint: string, fetcher?: typeof fetch);
    reconstruct(input: ReconstructionRequest, signal?: AbortSignal): Promise<ReconstructionResult>;
}
