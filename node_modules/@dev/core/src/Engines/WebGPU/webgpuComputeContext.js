import { Logger } from "../../Misc/logger";
// Bind group descriptors contain both opaque GPU objects and mutable buffer ranges.
class ComputeBufferBinding {
    constructor(buffer, size) {
        this.buffer = buffer;
        this.size = size;
        this.offset = 0;
    }
}
/** @internal */
export class WebGPUComputeContext {
    getBindGroups(bindings, computePipeline, bindingsMapping) {
        this._prepareBindGroups(bindings, computePipeline, bindingsMapping);
        this._bindGroupsExposed = true;
        return this._bindGroups;
    }
    bindGroupsToPass(pass, bindings, computePipeline, bindingsMapping) {
        this._prepareBindGroups(bindings, computePipeline, bindingsMapping);
        for (let i = 0; i < this._bindGroups.length; ++i) {
            const group = this._bindGroups[i];
            if (group) {
                pass.setBindGroup(i, group);
            }
        }
    }
    _prepareBindGroups(bindings, computePipeline, bindingsMapping) {
        if (!bindingsMapping) {
            throw new Error("WebGPUComputeContext.getBindGroups: bindingsMapping is required until browsers support reflection for wgsl shaders!");
        }
        if (this._pipeline !== computePipeline) {
            this.clear();
            this._pipeline = computePipeline;
        }
        if (!this._bindGroupsValid) {
            const bindGroupEntriesExist = this._bindGroupEntries.length > 0;
            for (const key in bindings) {
                const binding = bindings[key], location = bindingsMapping[key], group = location.group, index = location.binding, type = binding.type, object = binding.object;
                let indexInGroupEntries = binding.indexInGroupEntries;
                let entries = this._bindGroupEntries[group];
                if (!entries) {
                    entries = this._bindGroupEntries[group] = [];
                }
                switch (type) {
                    case 5 /* ComputeBindingType.Sampler */: {
                        const sampler = object;
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            entries[indexInGroupEntries].resource = this._cacheSampler.getSampler(sampler);
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            entries.push({
                                binding: index,
                                resource: this._cacheSampler.getSampler(sampler),
                            });
                        }
                        break;
                    }
                    case 0 /* ComputeBindingType.Texture */:
                    case 4 /* ComputeBindingType.TextureWithoutSampler */: {
                        const texture = object;
                        const hardwareTexture = texture._texture._hardwareTexture;
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            if (type === 0 /* ComputeBindingType.Texture */) {
                                entries[indexInGroupEntries++].resource = this._cacheSampler.getSampler(texture._texture);
                            }
                            entries[indexInGroupEntries].resource = hardwareTexture.view;
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            if (type === 0 /* ComputeBindingType.Texture */) {
                                entries.push({
                                    binding: index - 1,
                                    resource: this._cacheSampler.getSampler(texture._texture),
                                });
                            }
                            entries.push({
                                binding: index,
                                resource: hardwareTexture.view,
                            });
                        }
                        break;
                    }
                    case 8 /* ComputeBindingType.InternalTexture */: {
                        const texture = object;
                        const hardwareTexture = texture._hardwareTexture;
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            entries[indexInGroupEntries].resource = hardwareTexture.view;
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            entries.push({
                                binding: index,
                                resource: hardwareTexture.view,
                            });
                        }
                        break;
                    }
                    case 1 /* ComputeBindingType.StorageTexture */: {
                        const texture = object;
                        const hardwareTexture = texture._texture._hardwareTexture;
                        if ((hardwareTexture.textureAdditionalUsages & 8 /* WebGPUConstants.TextureUsage.StorageBinding */) === 0) {
                            Logger.Error(`computeDispatch: The texture (name=${texture.name}, uniqueId=${texture.uniqueId}) is not a storage texture!`, 50);
                        }
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            entries[indexInGroupEntries].resource = hardwareTexture.viewForWriting;
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            entries.push({
                                binding: index,
                                resource: hardwareTexture.viewForWriting,
                            });
                        }
                        break;
                    }
                    case 6 /* ComputeBindingType.ExternalTexture */: {
                        this._volatileGroups[group] = true;
                        const texture = object;
                        const externalTexture = texture.underlyingResource;
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            entries[indexInGroupEntries].resource = this._device.importExternalTexture({ source: externalTexture });
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            entries.push({
                                binding: index,
                                resource: this._device.importExternalTexture({ source: externalTexture }),
                            });
                        }
                        break;
                    }
                    case 2 /* ComputeBindingType.UniformBuffer */:
                    case 3 /* ComputeBindingType.StorageBuffer */:
                    case 7 /* ComputeBindingType.DataBuffer */: {
                        const dataBuffer = type === 7 /* ComputeBindingType.DataBuffer */
                            ? object
                            : type === 2 /* ComputeBindingType.UniformBuffer */
                                ? object.getBuffer()
                                : object.getBuffer();
                        const webgpuBuffer = dataBuffer.underlyingResource;
                        if (indexInGroupEntries !== undefined && bindGroupEntriesExist) {
                            entries[indexInGroupEntries].resource.buffer = webgpuBuffer;
                            entries[indexInGroupEntries].resource.size = dataBuffer.capacity;
                        }
                        else {
                            binding.indexInGroupEntries = entries.length;
                            entries.push({
                                binding: index,
                                resource: new ComputeBufferBinding(webgpuBuffer, dataBuffer.capacity),
                            });
                        }
                        break;
                    }
                }
            }
            for (let i = 0; i < this._bindGroupEntries.length; ++i) {
                const entries = this._bindGroupEntries[i];
                if (!entries) {
                    this._bindGroups[i] = undefined;
                    continue;
                }
                this._bindGroups[i] = this._getBindGroup(computePipeline, i, entries, this._volatileGroups[i] === true);
                this._volatileGroups[i] = false;
            }
            this._bindGroups.length = this._bindGroupEntries.length;
            this._bindGroupsValid = true;
        }
    }
    constructor(device, cacheSampler) {
        this._bindGroups = [];
        this._bindGroupsValid = false;
        this._bindGroupsExposed = false;
        // Groups with an external texture, marked while their entries are refreshed. The imported handle expires, so their bind groups are never retained.
        this._volatileGroups = [];
        this._device = device;
        this._cacheSampler = cacheSampler;
        this.uniqueId = WebGPUComputeContext._Counter++;
        this._bindGroupEntries = [];
        this.clear();
    }
    _getBindGroup(pipeline, index, entries, isVolatile) {
        if (!this._recentGroups || isVolatile) {
            if (this._recentGroups?.[index]) {
                this._recentGroups[index].length = 0;
            }
            return this._device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries });
        }
        // Two signatures cover alternating storage buffers. Keep them on the dispatch context,
        // not on the pipeline: unrelated systems can share a compiled effect.
        // The last slot holds the most recently used signature, so a third signature replaces the least recently used one.
        const recent = (this._recentGroups[index] ??= []);
        for (let slot = 0; slot < recent.length; ++slot) {
            const cached = recent[slot];
            if (cached.resources.length !== entries.length) {
                continue;
            }
            let i = 0;
            for (; i < entries.length; ++i) {
                // Binding numbers are fixed when the context appends an entry.
                const a = entries[i].resource;
                const b = cached.resources[i];
                if (a === b) {
                    continue;
                }
                if (!(a instanceof ComputeBufferBinding && b instanceof ComputeBufferBinding && a.buffer === b.buffer && a.size === b.size)) {
                    break;
                }
            }
            if (i === entries.length) {
                if (slot === 0 && recent.length === 2) {
                    recent[0] = recent[1];
                    recent[1] = cached;
                }
                return cached.group;
            }
        }
        const group = this._device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries });
        let record;
        if (recent.length === 2) {
            record = recent[0];
            recent[0] = recent[1];
            recent[1] = record;
            record.group = group;
        }
        else {
            record = { group, resources: [] };
            recent.push(record);
        }
        for (let i = 0; i < entries.length; ++i) {
            const r = entries[i].resource;
            const old = record.resources[i];
            if (r instanceof ComputeBufferBinding && old instanceof ComputeBufferBinding) {
                old.buffer = r.buffer;
                old.size = r.size;
            }
            else {
                record.resources[i] = r instanceof ComputeBufferBinding ? new ComputeBufferBinding(r.buffer, r.size) : r;
            }
        }
        record.resources.length = entries.length;
        return group;
    }
    clear(reuseMatchingGroups = false) {
        this._recentGroups = reuseMatchingGroups ? (this._recentGroups ?? []) : undefined;
        this._bindGroupsValid = false;
        // Dispatch consumes the list immediately. Only detach storage returned to a caller.
        if (this._bindGroupsExposed) {
            this._bindGroups = [];
            this._bindGroupsExposed = false;
        }
        else if (!reuseMatchingGroups) {
            this._bindGroups.length = 0;
        }
        // A retaining clear keeps the list as is: the next dispatch overwrites every slot, and truncating the list would only make it allocate its storage again.
        // Don't reset _bindGroupEntries if they have already been created, they are still ok even if we have to clear _bindGroups (the layout of the compute shader can't change once created)
    }
}
WebGPUComputeContext._Counter = 0;
