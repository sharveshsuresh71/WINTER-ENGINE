export interface LodLevel<T> {
    distance: number;
    asset: T;
}
/** Selects the coarsest level whose threshold is not greater than camera distance. */
export declare function selectLod<T>(levels: readonly LodLevel<T>[], distance: number): T;
export declare class LodHysteresis<T> {
    readonly levels: readonly LodLevel<T>[];
    readonly hysteresis: number;
    private last?;
    constructor(levels: readonly LodLevel<T>[], hysteresis?: number);
    select(distance: number): T;
}
/**
 * Index of the LOD level to draw for a camera distance, given ascending switch distances
 * (as returned by lodThresholds). Distance below thresholds[0] gives 0, at or above
 * thresholds[n-1] gives n. An empty list always gives 0.
 */
export declare function lodIndex(thresholds: readonly number[], distance: number): number;
