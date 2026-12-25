/** This file must only contain pure code and pure imports */
import { ThinWebGPUEngine } from "core/Engines/thinWebGPUEngine";
import { WebGPURenderItemBeginOcclusionQuery, WebGPURenderItemEndOcclusionQuery } from "../webgpuBundleList";
let _Registered = false;
/**
 * Register side effects for enginesWebGPUExtensionsEngineQuery.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterEnginesWebGPUExtensionsEngineQuery() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    ThinWebGPUEngine.prototype.getGPUFrameTimeCounter = function () {
        return this._timestampQuery.gpuFrameTimeCounter;
    };
    ThinWebGPUEngine.prototype.captureGPUFrameTime = function (value) {
        this._timestampQuery.enable = value && !!this._caps.timerQuery;
    };
    ThinWebGPUEngine.prototype.createQuery = function () {
        return this._occlusionQuery.createQuery();
    };
    ThinWebGPUEngine.prototype.deleteQuery = function (query) {
        this._occlusionQuery.deleteQuery(query);
        return this;
    };
    ThinWebGPUEngine.prototype.isQueryResultAvailable = function (query) {
        return this._occlusionQuery.isQueryResultAvailable(query);
    };
    ThinWebGPUEngine.prototype.getQueryResult = function (query) {
        return this._occlusionQuery.getQueryResult(query);
    };
    ThinWebGPUEngine.prototype.beginOcclusionQuery = function (algorithmType, query) {
        if (this._lazyClearPending) {
            // a draw in the query that samples the target of the recorded clear would issue it, ending the render pass of the query
            // (see AbstractEngine.lazyClear)
            this._flushLazyClear();
        }
        if (this.compatibilityMode) {
            if (this._occlusionQueryActive) {
                return false;
            }
            const renderPass = this._getCurrentRenderPass();
            if (renderPass && this._occlusionQuery.canBeginQuery(query)) {
                // Batched draws issued before the query must not be counted by it.
                this._flushRenderPassCommands();
                renderPass.beginOcclusionQuery(query);
                this._occlusionQueryActive = true;
                this._lazyClearQueryOpen = true;
                return true;
            }
        }
        else {
            this._bundleList.addItem(new WebGPURenderItemBeginOcclusionQuery(query));
            this._lazyClearQueryOpen = true;
            return true;
        }
        return false;
    };
    ThinWebGPUEngine.prototype.endOcclusionQuery = function () {
        this._lazyClearQueryOpen = false;
        if (this.compatibilityMode) {
            if (this._occlusionQueryActive) {
                // Batched draws issued while the query was open must be recorded inside it, otherwise the
                // query reports zero samples and the mesh is wrongly considered occluded.
                this._flushRenderPassCommands();
                this._currentRenderPass?.endOcclusionQuery();
                this._occlusionQueryActive = false;
            }
        }
        else {
            this._bundleList.addItem(new WebGPURenderItemEndOcclusionQuery());
        }
        return this;
    };
}
