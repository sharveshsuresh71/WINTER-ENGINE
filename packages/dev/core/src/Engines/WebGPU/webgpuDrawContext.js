import * as WebGPUConstants from "./webgpuConstants";
export class WebGPUDrawContext {
    /** Drops all fast bundles and their pipeline references. @internal */
    _invalidateFastBundles() {
        this.fastBundle = undefined;
        this._fastBundlePipeline = undefined;
        this._fastBundleWithoutColorWrite = undefined;
        this._fastBundleWithoutColorWritePipeline = undefined;
        this._previousFastBundle = undefined;
        this._previousFastBundlePipeline = undefined;
        this._previousFastBundleWithoutColorWrite = undefined;
        this._previousFastBundleWithoutColorWritePipeline = undefined;
        this._fastBundleDraw = undefined;
    }
    /**
     * Checks if the draw context is dirty.
     * @param materialContextUpdateId The update ID of the material context associated with the draw context.
     * @returns True if the draw or material context is dirty, false otherwise.
     */
    isDirty(materialContextUpdateId) {
        return this._isDirty || this._materialContextUpdateId !== materialContextUpdateId;
    }
    /**
     * Resets the dirty state of the draw context.
     * @param materialContextUpdateId The update ID of the material context associated with the draw context.
     */
    resetIsDirty(materialContextUpdateId) {
        this._isDirty = false;
        this._materialContextUpdateId = materialContextUpdateId;
    }
    get enableIndirectDraw() {
        return this._enableIndirectDraw;
    }
    set enableIndirectDraw(enable) {
        this._enableIndirectDrawInCompatMode = true;
        if (this._enableIndirectDraw === enable) {
            return;
        }
        this._enableIndirectDraw = enable;
        // a recorded draw references the indirect buffer it drew with, or none: the buffer is released or created below
        this._recordedDraw = undefined;
        if (!enable && !this._useInstancing && this.indirectDrawBuffer) {
            this._bufferManager.releaseBuffer(this.indirectDrawBuffer);
            this.indirectDrawBuffer = undefined;
            this._indirectDrawData = undefined;
        }
        else if (enable && !this.indirectDrawBuffer) {
            this.indirectDrawBuffer = this._bufferManager.createRawBuffer(20, WebGPUConstants.BufferUsage.CopyDst | WebGPUConstants.BufferUsage.Indirect | WebGPUConstants.BufferUsage.Storage, undefined, "IndirectDrawBuffer");
            this._indirectDrawData = new Uint32Array(5);
            this._indirectDrawData[3] = 0;
            this._indirectDrawData[4] = 0;
        }
    }
    get useInstancing() {
        return this._useInstancing;
    }
    set useInstancing(use) {
        if (this._useInstancing === use) {
            return;
        }
        this._useInstancing = use;
        this._currentInstanceCount = -1;
        const enableIndirectDrawInCompatMode = this._enableIndirectDrawInCompatMode;
        this.enableIndirectDraw = use;
        this._enableIndirectDrawInCompatMode = enableIndirectDrawInCompatMode;
    }
    /**
     * Creates a new WebGPUDrawContext.
     * @param bufferManager The buffer manager used to manage WebGPU buffers.
     * @param _dummyIndexBuffer A dummy index buffer to be bound as the "indices"
     * storage buffer when no index buffer is provided.
     */
    constructor(bufferManager, _dummyIndexBuffer) {
        this._dummyIndexBuffer = _dummyIndexBuffer;
        /**
         * @internal
         * By default, indirect draws are enabled in NON compatibility mode only
         * To enable indirect draws in compatibility mode (done by the end user), enableIndirectDraw must be set to true
         */
        this._enableIndirectDrawInCompatMode = false;
        /**
         * @internal The application's buffer the draw reads its arguments from, filled on the GPU (SubMesh.setIndirectDrawBuffer): it goes
         * before indirectDrawBuffer, in every mode, and the draw context never writes into it nor releases it
         */
        this._externalIndirectDrawBuffer = null;
        /** @internal The offset of the arguments in _externalIndirectDrawBuffer, in bytes */
        this._externalIndirectDrawByteOffset = 0;
        this._bufferManager = bufferManager;
        this.uniqueId = WebGPUDrawContext._Counter++;
        this._useInstancing = false;
        this._currentInstanceCount = 0;
        this._enableIndirectDraw = false;
        this._vertexPullingEnabled = false;
        this.reset();
    }
    /**
     * @internal Binds the application's buffer of GPU-written arguments, or clears the binding with null. A new buffer or offset
     * records the draw's bundle again; new contents written into the same buffer do not, the bundle reading them at each execution.
     * A reset keeps the binding, which belongs to the sub mesh's pass and not to the effect.
     */
    _setExternalIndirectDraw(buffer, byteOffset) {
        const offset = buffer ? byteOffset : 0;
        if (buffer === this._externalIndirectDrawBuffer && offset === this._externalIndirectDrawByteOffset) {
            return;
        }
        this._externalIndirectDrawBuffer = buffer;
        this._externalIndirectDrawByteOffset = offset;
        this._isDirty = true;
        this._invalidateFastBundles();
    }
    reset() {
        this._releaseUniformBufferSlots();
        this.buffers = {};
        this._isDirty = true;
        this._materialContextUpdateId = 0;
        this._invalidateFastBundles();
        this._recordedDraw = undefined;
        this.bindGroups = undefined;
        this._vertexPullingEnabled = false;
    }
    /** Invalidates cached vertex bindings without releasing draw resources. @internal */
    _invalidateVertexBuffers() {
        this._invalidateFastBundles();
        // Refresh storage-buffer bindings on the next vertex-pulling draw.
        this._vertexPullingEnabled = false;
    }
    /**
     * Associates a buffer to the draw context.
     * @param name The name of the buffer.
     * @param buffer The buffer to set.
     */
    setBuffer(name, buffer) {
        this._isDirty ||= buffer?.uniqueId !== this.buffers[name]?.uniqueId;
        this.buffers[name] = buffer;
    }
    setIndirectData(indexOrVertexCount, instanceCount, firstIndexOrVertex, forceUpdate = false) {
        const data = this._indirectDrawData;
        if (!this.indirectDrawBuffer || !data) {
            return;
        }
        if (!forceUpdate && instanceCount === this._currentInstanceCount && indexOrVertexCount === data[0] && firstIndexOrVertex === data[2]) {
            // The current buffer is already up to date so do nothing
            // (the index or vertex range is checked too: a sub mesh can move its range and keep its instance count)
            return;
        }
        this._currentInstanceCount = instanceCount;
        data[0] = indexOrVertexCount;
        data[1] = instanceCount;
        data[2] = firstIndexOrVertex;
        this._bufferManager.setRawData(this.indirectDrawBuffer, 0, data, 0, 20);
    }
    /**
     * Setup or disable vertex pulling as needed.
     * @param useVertexPulling Use vertex pulling or not
     * @param webgpuPipelineContext The WebGPU pipeline context
     * @param vertexBuffers The current vertex buffers
     * @param indexBuffer The current index buffer
     * @param overrideVertexBuffers The vertex buffers to override
     */
    setVertexPulling(useVertexPulling, webgpuPipelineContext, vertexBuffers, indexBuffer, overrideVertexBuffers) {
        if (this._vertexPullingEnabled === useVertexPulling) {
            return;
        }
        this._vertexPullingEnabled = useVertexPulling;
        this._isDirty = true;
        const bufferNames = webgpuPipelineContext.shaderProcessingContext.bufferNames;
        if (overrideVertexBuffers) {
            for (const attributeName in overrideVertexBuffers) {
                const vertexBuffer = overrideVertexBuffers[attributeName];
                if (!vertexBuffer || bufferNames.indexOf(attributeName) === -1) {
                    continue;
                }
                const buffer = vertexBuffer.effectiveBuffer;
                this.setBuffer(attributeName, useVertexPulling ? buffer : null);
            }
        }
        for (const attributeName in vertexBuffers) {
            if (overrideVertexBuffers && attributeName in overrideVertexBuffers) {
                continue;
            }
            const vertexBuffer = vertexBuffers[attributeName];
            if (!vertexBuffer || bufferNames.indexOf(attributeName) === -1) {
                continue;
            }
            const buffer = vertexBuffer.effectiveBuffer;
            this.setBuffer(attributeName, useVertexPulling ? buffer : null);
        }
        if (bufferNames.indexOf("indices") !== -1) {
            this.setBuffer("indices", !useVertexPulling ? null : (indexBuffer ?? this._dummyIndexBuffer));
        }
    }
    dispose() {
        this._releaseUniformBufferSlots();
        if (this.indirectDrawBuffer) {
            this._bufferManager.releaseBuffer(this.indirectDrawBuffer);
            this.indirectDrawBuffer = undefined;
            this._indirectDrawData = undefined;
        }
        this._invalidateFastBundles();
        this._recordedDraw = undefined;
        this.bindGroups = undefined;
        this.buffers = undefined;
        this._enableIndirectDraw = false;
    }
    /** @internal */
    _releaseUniformBufferSlots() {
        const buffers = this._uniformBuffersWithOwnedSlot;
        if (!buffers) {
            return;
        }
        // _releaseOwnerSlot removes its reciprocal entry; pop first to avoid skipping
        // entries when several buffers were registered on this context.
        while (buffers.length) {
            buffers.pop()._releaseOwnerSlot(this);
        }
        this._uniformBuffersWithOwnedSlot = undefined;
    }
}
WebGPUDrawContext._Counter = 0;
