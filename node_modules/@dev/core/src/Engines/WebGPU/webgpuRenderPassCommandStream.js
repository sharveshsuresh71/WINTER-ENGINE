import { Logger } from "../../Misc/logger";
/**
 * Version of the render-pass command-stream encoding. The host decoder reports the version it was
 * built against through IWebGPURenderPassCommandRecorderProvider.protocolVersion; when the versions
 * differ, the stream disables itself and draws fall back to direct encoder calls. This mirrors the
 * PROTOCOL_VERSION guard of the bgfx-based NativeEngine, soft-failing instead of throwing because
 * this path is an optimization rather than the engine's only transport. Bump it whenever opcodes or
 * command layouts change.
 */
export const WebGPURenderPassCommandStreamProtocolVersion = 1;
/**
 * Upper bound on the draws batched into one host recording call. Bounding the batch keeps the
 * command words and the retained resource references at a fixed, reusable capacity over long
 * sessions (no unbounded growth, no regrowth churn) while still amortizing the bridge crossing over
 * up to this many draws.
 */
export const WebGPURenderPassCommandStreamMaxDrawsPerBatch = 1024;
/** @internal */
export const WebGPURenderPassCommandOpcode = {
    setPipeline: 1,
    setBindGroup: 2,
    setVertexBuffer: 3,
    setIndexBuffer: 4,
    draw: 9,
    drawIndexed: 10,
    drawIndirect: 11,
    drawIndexedIndirect: 12,
};
/** @internal */
export const WebGPURenderPassDrawKind = {
    INDEXED: 0,
    NON_INDEXED: 1,
};
const DefaultBufferOffset = 0;
const DefaultBaseVertex = 0;
const DefaultFirstInstance = 0;
const NoDynamicOffsets = 0;
const U64WordCount = 2;
/**
 * Creates a reusable indexed draw command. Every field must be (re)assigned before each submission.
 * @internal
 */
export function CreateWebGPURenderPassIndexedDrawCommand() {
    return {
        renderPass: null,
        drawKind: WebGPURenderPassDrawKind.INDEXED,
        pipeline: null,
        bindGroups: [],
        vertexBuffers: [],
        indexBuffer: null,
        indexFormat: "uint32" /* WebGPUConstants.IndexFormat.Uint32 */,
        count: 0,
        instancesCount: 0,
        start: 0,
        indirectDrawBuffer: null,
        indirectDrawByteOffset: 0,
    };
}
/**
 * Creates a reusable non-indexed draw command. Every field must be (re)assigned before each submission.
 * @internal
 */
export function CreateWebGPURenderPassNonIndexedDrawCommand() {
    return {
        renderPass: null,
        drawKind: WebGPURenderPassDrawKind.NON_INDEXED,
        pipeline: null,
        bindGroups: [],
        vertexBuffers: [],
        indexBuffer: null,
        indexFormat: null,
        count: 0,
        instancesCount: 0,
        start: 0,
        indirectDrawBuffer: null,
        indirectDrawByteOffset: 0,
    };
}
/** @internal */
export function ApplyWebGPURenderPassDrawCommand(command) {
    const renderPass = command.renderPass;
    const isIndexedDraw = command.drawKind === WebGPURenderPassDrawKind.INDEXED;
    renderPass.setPipeline(command.pipeline);
    if (isIndexedDraw) {
        renderPass.setIndexBuffer(command.indexBuffer.underlyingResource, command.indexFormat, DefaultBufferOffset);
    }
    for (let index = 0; index < command.vertexBuffers.length; index++) {
        const vertexBuffer = command.vertexBuffers[index];
        const buffer = vertexBuffer.effectiveBuffer;
        if (buffer) {
            renderPass.setVertexBuffer(index, buffer.underlyingResource, vertexBuffer._validOffsetRange ? 0 : vertexBuffer.byteOffset);
        }
    }
    for (let i = 0; i < command.bindGroups.length; i++) {
        renderPass.setBindGroup(i, command.bindGroups[i]);
    }
    if (command.indirectDrawBuffer) {
        if (isIndexedDraw) {
            renderPass.drawIndexedIndirect(command.indirectDrawBuffer, command.indirectDrawByteOffset);
        }
        else {
            renderPass.drawIndirect(command.indirectDrawBuffer, command.indirectDrawByteOffset);
        }
    }
    else if (isIndexedDraw) {
        renderPass.drawIndexed(command.count, command.instancesCount || 1, command.start, DefaultBaseVertex, DefaultFirstInstance);
    }
    else {
        renderPass.draw(command.count, command.instancesCount || 1, command.start, DefaultFirstInstance);
    }
}
function ReadU64(words, index) {
    return words[index] + words[index + 1] * 0x100000000;
}
/** @internal */
export class WebGPURenderPassCommandStream {
    constructor(_options) {
        this._options = _options;
        this._commandWords = new Uint32Array(256);
        this._commandWordCount = 0;
        this._drawCount = 0;
        this._renderPass = null;
        this._pipelineId = 0;
        this._indexBufferId = 0;
        this._indexFormat = null;
        this._vertexBufferIds = [];
        this._vertexBufferOffsets = [];
        this._bindGroupIds = [];
        this._scratchVertexBufferIds = [];
        this._scratchVertexBufferOffsets = [];
        this._scratchBindGroupIds = [];
        // One entry per pending command word that references a backend object, in encoding order. It
        // pins those objects until the host has consumed the batch and lets a rejected batch be replayed.
        this._pendingResources = [];
        this._pendingResourceCount = 0;
        this._disabledAfterFailure = false;
    }
    flush() {
        const renderPass = this._renderPass;
        const wordCount = this._commandWordCount;
        if (!renderPass || wordCount === 0) {
            // Nothing is pending: keep this path free of any work so disabled engines pay nothing per draw.
            return false;
        }
        const recordCommands = renderPass._recordCommands;
        if (typeof recordCommands !== "function") {
            this._recoverFromRejectedBatch(renderPass, "recorder-missing", "WebGPU render pass command stream cannot flush: the active render pass does not support command recording.");
            return false;
        }
        let recorded = false;
        let didThrow = false;
        let thrown;
        try {
            recorded = recordCommands.call(renderPass, this._commandWords, this._drawCount, 0, 0, wordCount) === true;
        }
        catch (error) {
            // Classify by the fact that the recorder threw, not by the thrown value: false, 0 or "" are exceptions too.
            didThrow = true;
            thrown = error;
        }
        if (recorded) {
            this.reset();
            return true;
        }
        // A recording failure past the handshake indicates a broken host decoder. The provider declared
        // atomic recording, so the batch is replayed directly and the stream falls back permanently to
        // direct encoder calls. Read the host error first: the direct calls may overwrite it.
        const hostError = this._options.getProvider()?.getLastError?.();
        const hostDetail = hostError && hostError.length > 0 ? `: ${hostError}` : "";
        if (didThrow) {
            const thrownText = thrown instanceof Error ? thrown.message : String(thrown);
            const thrownDetail = thrownText.length > 0 ? thrownText : "an empty value";
            this._recoverFromRejectedBatch(renderPass, "recording-threw", `WebGPU render pass command stream recording threw: ${thrownDetail}${hostDetail}.`, hostError);
        }
        else {
            this._recoverFromRejectedBatch(renderPass, "recording-rejected", `WebGPU render pass command stream recording failed${hostDetail}.`, hostError);
        }
        return false;
    }
    reset() {
        this._commandWordCount = 0;
        this._drawCount = 0;
        this._renderPass = null;
        this._pipelineId = 0;
        this._indexBufferId = 0;
        this._indexFormat = null;
        this._vertexBufferIds.length = 0;
        this._vertexBufferOffsets.length = 0;
        this._bindGroupIds.length = 0;
        // Release the retained objects without shrinking the array so long sessions reuse its capacity.
        const pendingResources = this._pendingResources;
        for (let index = 0; index < this._pendingResourceCount; index++) {
            pendingResources[index] = null;
        }
        this._pendingResourceCount = 0;
    }
    tryAppend(command) {
        if (this._disabledAfterFailure) {
            return false;
        }
        const provider = this._options.getProvider();
        if (!provider || !provider.isEnabled()) {
            return false;
        }
        if (provider.protocolVersion !== WebGPURenderPassCommandStreamProtocolVersion) {
            this._disable("protocol-mismatch", `WebGPU render pass command stream protocol mismatch: the host decoder reports version ${provider.protocolVersion} but the engine encodes version ${WebGPURenderPassCommandStreamProtocolVersion}.`);
            return false;
        }
        // Replaying a rejected batch is only safe when the host promises that a rejected batch recorded
        // nothing. A provider built against the version-1 contract alone never enters that recovery path.
        if (provider.recordsAtomically !== true) {
            this._disable("atomic-recording-unsupported", "WebGPU render pass command stream requires a host decoder that records each batch atomically (IWebGPURenderPassCommandRecorderProvider.recordsAtomically); this provider does not declare it.");
            return false;
        }
        const recordCommands = command.renderPass._recordCommands;
        if (typeof recordCommands !== "function") {
            return false;
        }
        const pipelineId = this._getValidResourceId(provider, command.pipeline);
        if (pipelineId === 0) {
            return false;
        }
        const isIndexedDraw = command.drawKind === WebGPURenderPassDrawKind.INDEXED;
        const indexBufferId = isIndexedDraw ? this._getValidResourceId(provider, command.indexBuffer.underlyingResource) : 0;
        if (isIndexedDraw && indexBufferId === 0) {
            return false;
        }
        const vertexBufferIds = this._scratchVertexBufferIds;
        const vertexBufferOffsets = this._scratchVertexBufferOffsets;
        for (let index = 0; index < command.vertexBuffers.length; index++) {
            const vertexBuffer = command.vertexBuffers[index];
            const buffer = vertexBuffer.effectiveBuffer;
            if (!buffer) {
                vertexBufferIds[index] = 0;
                vertexBufferOffsets[index] = 0;
                continue;
            }
            const bufferId = this._getValidResourceId(provider, buffer.underlyingResource);
            if (bufferId === 0) {
                return false;
            }
            vertexBufferIds[index] = bufferId;
            vertexBufferOffsets[index] = vertexBuffer._validOffsetRange ? 0 : vertexBuffer.byteOffset;
        }
        const bindGroupIds = this._scratchBindGroupIds;
        for (let i = 0; i < command.bindGroups.length; i++) {
            const bindGroupId = this._getValidResourceId(provider, command.bindGroups[i]);
            if (bindGroupId === 0) {
                return false;
            }
            bindGroupIds[i] = bindGroupId;
        }
        const indirectDrawBufferId = command.indirectDrawBuffer ? this._getValidResourceId(provider, command.indirectDrawBuffer) : 0;
        if (command.indirectDrawBuffer && indirectDrawBufferId === 0) {
            return false;
        }
        if (this._renderPass && (this._renderPass !== command.renderPass || this._drawCount >= WebGPURenderPassCommandStreamMaxDrawsPerBatch)) {
            this.flush();
            if (this._disabledAfterFailure) {
                return false;
            }
        }
        this._renderPass = command.renderPass;
        if (this._pipelineId !== pipelineId) {
            this._pushU32(WebGPURenderPassCommandOpcode.setPipeline);
            this._pushU64(pipelineId);
            this._retain(command.pipeline);
            this._pipelineId = pipelineId;
        }
        if (isIndexedDraw) {
            if (this._indexBufferId !== indexBufferId || this._indexFormat !== command.indexFormat) {
                this._pushU32(WebGPURenderPassCommandOpcode.setIndexBuffer);
                this._pushU64(indexBufferId);
                this._pushU32(command.indexFormat === "uint32" /* WebGPUConstants.IndexFormat.Uint32 */ ? 1 : 0);
                this._pushU64(DefaultBufferOffset);
                this._pushU64Max();
                this._retain(command.indexBuffer.underlyingResource);
                this._indexBufferId = indexBufferId;
                this._indexFormat = command.indexFormat;
            }
        }
        for (let index = 0; index < command.vertexBuffers.length; index++) {
            const bufferId = vertexBufferIds[index];
            if (!bufferId) {
                continue;
            }
            const offset = vertexBufferOffsets[index];
            if (this._vertexBufferIds[index] !== bufferId || this._vertexBufferOffsets[index] !== offset) {
                this._pushU32(WebGPURenderPassCommandOpcode.setVertexBuffer);
                this._pushU32(index);
                this._pushU64(bufferId);
                this._pushU64(offset);
                this._pushU64Max();
                this._retain(command.vertexBuffers[index].effectiveBuffer.underlyingResource);
                this._vertexBufferIds[index] = bufferId;
                this._vertexBufferOffsets[index] = offset;
            }
        }
        for (let i = 0; i < command.bindGroups.length; i++) {
            const bindGroupId = bindGroupIds[i];
            if (this._bindGroupIds[i] !== bindGroupId) {
                this._pushU32(WebGPURenderPassCommandOpcode.setBindGroup);
                this._pushU32(i);
                this._pushU64(bindGroupId);
                this._pushU32(NoDynamicOffsets);
                this._retain(command.bindGroups[i]);
                this._bindGroupIds[i] = bindGroupId;
            }
        }
        if (command.indirectDrawBuffer) {
            this._pushU32(isIndexedDraw ? WebGPURenderPassCommandOpcode.drawIndexedIndirect : WebGPURenderPassCommandOpcode.drawIndirect);
            this._pushU64(indirectDrawBufferId);
            this._pushU64(command.indirectDrawByteOffset);
            this._retain(command.indirectDrawBuffer);
        }
        else if (isIndexedDraw) {
            this._pushU32(WebGPURenderPassCommandOpcode.drawIndexed);
            this._pushU32(command.count);
            this._pushU32(command.instancesCount || 1);
            this._pushU32(command.start);
            this._pushU32(DefaultBaseVertex);
            this._pushU32(DefaultFirstInstance);
        }
        else {
            this._pushU32(WebGPURenderPassCommandOpcode.draw);
            this._pushU32(command.count);
            this._pushU32(command.instancesCount || 1);
            this._pushU32(command.start);
            this._pushU32(DefaultFirstInstance);
        }
        this._drawCount++;
        return true;
    }
    // Replays the pending batch through direct encoder calls, from the encoded words and the objects
    // retained for them, then resets and disables the stream. Used when the host rejected the batch
    // without recording it, so the frame keeps every draw.
    _recoverFromRejectedBatch(renderPass, reason, message, hostError) {
        const replayedDrawCount = this._drawCount;
        try {
            this._replayPending(renderPass);
        }
        finally {
            this.reset();
            this._disable(reason, `${message} The ${replayedDrawCount} draw(s) of this batch were replayed through direct encoder calls.`, hostError, replayedDrawCount);
        }
    }
    _replayPending(renderPass) {
        const words = this._commandWords;
        const wordCount = this._commandWordCount;
        const resources = this._pendingResources;
        let resourceIndex = 0;
        let index = 0;
        while (index < wordCount) {
            const opcode = words[index++];
            switch (opcode) {
                case WebGPURenderPassCommandOpcode.setPipeline: {
                    index += U64WordCount;
                    renderPass.setPipeline(resources[resourceIndex++]);
                    break;
                }
                case WebGPURenderPassCommandOpcode.setBindGroup: {
                    const slot = words[index++];
                    index += U64WordCount;
                    const dynamicOffsetCount = words[index++];
                    const bindGroup = resources[resourceIndex++];
                    if (dynamicOffsetCount === 0) {
                        renderPass.setBindGroup(slot, bindGroup);
                    }
                    else {
                        renderPass.setBindGroup(slot, bindGroup, words, index, dynamicOffsetCount);
                        index += dynamicOffsetCount;
                    }
                    break;
                }
                case WebGPURenderPassCommandOpcode.setVertexBuffer: {
                    const slot = words[index++];
                    index += U64WordCount;
                    const offset = ReadU64(words, index);
                    index += U64WordCount * 2; // offset and size (the size is always the whole buffer)
                    renderPass.setVertexBuffer(slot, resources[resourceIndex++], offset);
                    break;
                }
                case WebGPURenderPassCommandOpcode.setIndexBuffer: {
                    index += U64WordCount;
                    const format = words[index++] === 1 ? "uint32" /* WebGPUConstants.IndexFormat.Uint32 */ : "uint16" /* WebGPUConstants.IndexFormat.Uint16 */;
                    const offset = ReadU64(words, index);
                    index += U64WordCount * 2; // offset and size (the size is always the whole buffer)
                    renderPass.setIndexBuffer(resources[resourceIndex++], format, offset);
                    break;
                }
                case WebGPURenderPassCommandOpcode.draw: {
                    renderPass.draw(words[index], words[index + 1], words[index + 2], words[index + 3]);
                    index += 4;
                    break;
                }
                case WebGPURenderPassCommandOpcode.drawIndexed: {
                    renderPass.drawIndexed(words[index], words[index + 1], words[index + 2], words[index + 3] | 0, words[index + 4]);
                    index += 5;
                    break;
                }
                case WebGPURenderPassCommandOpcode.drawIndirect:
                case WebGPURenderPassCommandOpcode.drawIndexedIndirect: {
                    index += U64WordCount;
                    const offset = ReadU64(words, index);
                    index += U64WordCount;
                    const buffer = resources[resourceIndex++];
                    if (opcode === WebGPURenderPassCommandOpcode.drawIndexedIndirect) {
                        renderPass.drawIndexedIndirect(buffer, offset);
                    }
                    else {
                        renderPass.drawIndirect(buffer, offset);
                    }
                    break;
                }
                default: {
                    // The words were encoded by this stream, so this cannot happen; stop rather than guess at a layout.
                    Logger.Error(`WebGPU render pass command stream replay stopped at word ${index - 1}: unknown opcode ${opcode}.`);
                    return;
                }
            }
        }
    }
    _retain(resource) {
        this._pendingResources[this._pendingResourceCount++] = resource;
    }
    _getValidResourceId(provider, resource) {
        const id = provider.getResourceId(resource);
        // Ids are encoded into u64 command words from a JS number: reject ids that cannot round-trip exactly.
        return id > 0 && Number.isSafeInteger(id) ? id : 0;
    }
    _disable(reason, message, hostError, replayedDrawCount = 0) {
        this._disabledAfterFailure = true;
        const loggedMessage = `${message} Subsequent draws fall back to direct encoder calls.`;
        Logger.Error(loggedMessage);
        const provider = this._options.getProvider();
        if (provider?.onDisabled) {
            // A diagnostics hook must never take the frame down with it.
            try {
                provider.onDisabled({ reason, message: loggedMessage, hostError, replayedDrawCount });
            }
            catch (error) {
                Logger.Error(`WebGPU render pass command stream onDisabled handler threw: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }
    _ensureCapacity(additionalWords) {
        const requiredWords = this._commandWordCount + additionalWords;
        if (requiredWords <= this._commandWords.length) {
            return;
        }
        let capacity = this._commandWords.length;
        while (capacity < requiredWords) {
            capacity *= 2;
        }
        const commands = new Uint32Array(capacity);
        commands.set(this._commandWords.subarray(0, this._commandWordCount));
        this._commandWords = commands;
    }
    _pushU32(value) {
        this._ensureCapacity(1);
        this._commandWords[this._commandWordCount++] = value >>> 0;
    }
    _pushU64(value) {
        const normalized = Number.isFinite(value) && value > 0 ? value : 0;
        this._ensureCapacity(U64WordCount);
        this._commandWords[this._commandWordCount++] = normalized >>> 0;
        this._commandWords[this._commandWordCount++] = Math.floor(normalized / 0x100000000) >>> 0;
    }
    _pushU64Max() {
        this._ensureCapacity(U64WordCount);
        this._commandWords[this._commandWordCount++] = 0xffffffff;
        this._commandWords[this._commandWordCount++] = 0xffffffff;
    }
}
