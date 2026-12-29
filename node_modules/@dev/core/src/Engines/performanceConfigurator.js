// Tracked weakly where supported, so that a matrix created before the first engine and dropped since can be collected
const TrackWeakly = typeof WeakRef !== "undefined";
/** @internal */
export class PerformanceConfigurator {
    /**
     * @internal
     */
    static TrackMatrix(matrix) {
        PerformanceConfigurator.MatrixTrackedMatrices.push(TrackWeakly ? new WeakRef(matrix) : matrix);
    }
    /**
     * @internal
     */
    static SetMatrixPrecision(use64bits) {
        // Only the matrices created before the first engine (module level temporaries mostly) are tracked
        PerformanceConfigurator.MatrixTrackPrecisionChange = false;
        if (use64bits && !PerformanceConfigurator.MatrixUse64Bits) {
            if (PerformanceConfigurator.MatrixTrackedMatrices) {
                for (let m = 0; m < PerformanceConfigurator.MatrixTrackedMatrices.length; ++m) {
                    const tracked = PerformanceConfigurator.MatrixTrackedMatrices[m];
                    const matrix = TrackWeakly ? tracked.deref() : tracked;
                    if (!matrix) {
                        continue;
                    }
                    const values = matrix._m;
                    matrix._m = new Array(16);
                    for (let i = 0; i < 16; ++i) {
                        matrix._m[i] = values[i];
                    }
                }
            }
            // Keep the list until the tracked matrices are converted: a 32 bits engine can be created before a 64 bits one
            PerformanceConfigurator.MatrixTrackedMatrices = null;
        }
        PerformanceConfigurator.MatrixUse64Bits = use64bits;
        PerformanceConfigurator.MatrixCurrentType = PerformanceConfigurator.MatrixUse64Bits ? Array : Float32Array;
    }
}
/** @internal */
PerformanceConfigurator.MatrixUse64Bits = false;
/** @internal */
PerformanceConfigurator.MatrixTrackPrecisionChange = true;
/** @internal */
PerformanceConfigurator.MatrixCurrentType = Float32Array;
/** @internal */
PerformanceConfigurator.MatrixTrackedMatrices = [];
