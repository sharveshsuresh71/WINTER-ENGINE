/** This file must only contain pure code and pure imports */
import { IsIntegerTextureFormat } from "../Materials/Textures/textureHelper.functions";
import { WebGLPipelineContext } from "./WebGL/webGLPipelineContext";
import { ThinEngine } from "./thinEngine.pure";
import { AbstractEngine } from "./abstractEngine.pure";
import { RegisterAbstractEngineLazyClear } from "./AbstractEngine/abstractEngine.lazyClear.pure";
// The targets a texture is bound to: TEXTURE_2D, TEXTURE_CUBE_MAP, TEXTURE_2D_ARRAY and TEXTURE_3D
const TextureTargetCount = 4;
/**
 * Gets the index of a texture target in ThinEngine._boundTexturesByTarget
 * @param gl the context
 * @param target the target
 * @returns 0 for TEXTURE_2D, 1 for TEXTURE_CUBE_MAP, 2 for TEXTURE_2D_ARRAY, 3 for TEXTURE_3D
 */
function GetTextureTargetIndex(gl, target) {
    // TEXTURE_2D_ARRAY and TEXTURE_3D are undefined in a WebGL 1 context
    return target === gl.TEXTURE_CUBE_MAP ? 1 : target === gl.TEXTURE_2D_ARRAY ? 2 : target === gl.TEXTURE_3D ? 3 : 0;
}
/**
 * Keeps the unit a sampler uniform is set to (see WebGLPipelineContext._samplerUnits)
 * @param uniform the location written
 * @param unit the unit it is set to (-1: unknown)
 */
function SetSamplerUnit(uniform, unit) {
    const units = uniform._samplerUnits;
    if (units) {
        units[uniform._samplerIndex] = unit;
    }
}
/**
 * Gets the texture target a sampler type reads (OpenGL ES 3.0, 2.12.6)
 * @param gl the context
 * @param type the type of a uniform
 * @returns 0 for TEXTURE_2D, 1 for TEXTURE_CUBE_MAP, 2 for TEXTURE_2D_ARRAY, 3 for TEXTURE_3D, -1 if the uniform is not a sampler
 */
function GetSamplerTarget(gl, type) {
    // the constants of WebGL 2 are undefined in a WebGL 1 context
    if (type === gl.SAMPLER_2D || type === gl.SAMPLER_2D_SHADOW || type === gl.INT_SAMPLER_2D || type === gl.UNSIGNED_INT_SAMPLER_2D) {
        return 0;
    }
    if (type === gl.SAMPLER_CUBE || type === gl.SAMPLER_CUBE_SHADOW || type === gl.INT_SAMPLER_CUBE || type === gl.UNSIGNED_INT_SAMPLER_CUBE) {
        return 1;
    }
    if (type === gl.SAMPLER_2D_ARRAY || type === gl.SAMPLER_2D_ARRAY_SHADOW || type === gl.INT_SAMPLER_2D_ARRAY || type === gl.UNSIGNED_INT_SAMPLER_2D_ARRAY) {
        return 2;
    }
    if (type === gl.SAMPLER_3D || type === gl.INT_SAMPLER_3D || type === gl.UNSIGNED_INT_SAMPLER_3D) {
        return 3;
    }
    return -1;
}
let _ProgramSamplers;
/**
 * Reflects each linked program once and associates newly queried uniform locations with its sampler state.
 * @param context the pipeline context
 * @param names the queried uniform names
 * @param locations the locations returned by WebGL
 */
function CaptureSamplers(context, names, locations) {
    const gl = context.engine._gl;
    const program = context.program;
    if (!gl || !program || gl.isContextLost()) {
        context._samplerTargets = undefined;
        context._samplerUnits = undefined;
        return;
    }
    const programSamplers = (_ProgramSamplers ??= new WeakMap());
    let samplers = programSamplers.get(program);
    if (!samplers) {
        const indices = new Map();
        const targets = [];
        const units = [];
        const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        for (let index = 0; index < count; index++) {
            const info = gl.getActiveUniform(program, index);
            const target = info ? GetSamplerTarget(gl, info.type) : -1;
            if (info && target >= 0) {
                const name = info.name;
                const hasArraySuffix = name.endsWith("[0]");
                indices.set(name, targets.length);
                if (hasArraySuffix) {
                    indices.set(name.substring(0, name.length - 3), targets.length);
                }
                // Sampler arrays are checked against every unit, including writes to individual elements.
                targets.push(target + (info.size > 1 || hasArraySuffix ? 4 : 0));
                units.push(0);
            }
        }
        samplers = { indices, targets, units };
        programSamplers.set(program, samplers);
    }
    context._samplerTargets = samplers.targets;
    context._samplerUnits = samplers.units;
    for (let index = 0; index < names.length; index++) {
        const location = locations[index];
        const sampler = location && samplers.indices.get(names[index]);
        if (location && sampler !== undefined && sampler !== null) {
            location._samplerUnits = samplers.units;
            location._samplerIndex = sampler;
        }
    }
}
let _Registered = false;
/**
 * Registers the lazy clear of the WebGL engine (see AbstractEngine.lazyClear): without it, ThinEngine issues every clear at once.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterThinEngineLazyClear() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    RegisterAbstractEngineLazyClear();
    WebGLPipelineContext._CaptureSamplers = CaptureSamplers;
    const proto = ThinEngine.prototype;
    const abstractBeforeBind = AbstractEngine.prototype._lazyClearBeforeBind;
    const clearNow = proto.clear;
    const clearColorAttachment = proto._clearColorAttachment;
    const bindUnboundFramebuffer = proto._bindUnboundFramebuffer;
    const drawElementsType = proto.drawElementsType;
    const drawArraysType = proto.drawArraysType;
    const getUniforms = proto.getUniforms;
    const readPixels = proto.readPixels;
    const bindTextureDirectly = proto._bindTextureDirectly;
    const releaseTexture = proto._releaseTexture;
    const setInt = proto.setInt;
    const setIntArray = proto.setIntArray;
    const setTextureArray = proto.setTextureArray;
    proto._clearNow = clearNow;
    proto.clear = function (color, backBuffer, depth, stencil = false, stencilClearValue = 0) {
        if (this._deferClears && this._deferClear(color, backBuffer, depth, stencil, stencilClearValue)) {
            return;
        }
        if (this._lazyClearArmed) {
            this._flushLazyClear();
        }
        this._clearNow(color, backBuffer, depth, stencil, stencilClearValue);
    };
    proto._clearColorAttachment = function (attachmentIndex, color, format, type) {
        if (this._lazyClearArmed) {
            this._flushLazyClear();
        }
        clearColorAttachment.call(this, attachmentIndex, color, format, type);
    };
    proto._bindUnboundFramebuffer = function (framebuffer) {
        const changed = this._currentFramebuffer !== framebuffer;
        bindUnboundFramebuffer.call(this, framebuffer);
        if (changed && this._lazyClearPending) {
            this._lazyClearArmed = framebuffer === this._lazyClearFramebuffer;
        }
    };
    proto.drawElementsType = function (fillMode, indexStart, indexCount, instancesCount) {
        if (this._lazyClearPending) {
            this._lazyClearBeforeDraw();
        }
        drawElementsType.call(this, fillMode, indexStart, indexCount, instancesCount);
    };
    proto.drawArraysType = function (fillMode, verticesStart, verticesCount, instancesCount) {
        if (this._lazyClearPending) {
            this._lazyClearBeforeDraw();
        }
        drawArraysType.call(this, fillMode, verticesStart, verticesCount, instancesCount);
    };
    proto.getUniforms = function (pipelineContext, uniformsNames) {
        const results = getUniforms.call(this, pipelineContext, uniformsNames);
        if (this._tracksLazyClearBindings) {
            CaptureSamplers(pipelineContext, uniformsNames, results);
        }
        return results;
    };
    // eslint-disable-next-line @typescript-eslint/promise-function-async
    proto.readPixels = function (x, y, width, height, hasAlpha = true, flushRenderer = true, data = null) {
        if (this._lazyClearArmed && (!data || data.length >= width * height * (hasAlpha ? 4 : 3))) {
            this._flushLazyClear();
        }
        return readPixels.call(this, x, y, width, height, hasAlpha, flushRenderer, data);
    };
    proto._bindTextureDirectly = function (target, texture, forTextureDataUpdate = false, force = false) {
        if (this._lazyClearTarget) {
            // the texture is about to be sampled, read or written
            this._flushLazyClearOfTexture(texture);
        }
        // a texture is bound to the target of the unit unless it is bound already; no texture, unless none is
        const binds = !!texture || force || this._boundTexturesCache[this._activeChannel] !== null;
        const wasPreviouslyBound = bindTextureDirectly.call(this, target, texture, forTextureDataUpdate, force);
        if (this._tracksLazyClearBindings && binds) {
            const boundTextures = (this._boundTexturesByTarget ||= new Array(this._caps.maxCombinedTexturesImageUnits * TextureTargetCount).fill(null));
            const index = this._activeChannel * TextureTargetCount + GetTextureTargetIndex(this._gl, target);
            if (index < boundTextures.length) {
                boundTextures[index] = texture;
            }
        }
        return wasPreviouslyBound;
    };
    proto._releaseTexture = function (texture) {
        if (this._lazyClearTarget) {
            this._flushLazyClearOfTexture(texture);
        }
        releaseTexture.call(this, texture);
        // a deleted texture is unbound from the targets it was bound to (OpenGL ES 3.0, 3.8.1)
        const boundTextures = this._boundTexturesByTarget;
        for (let slot = 0; boundTextures && slot < boundTextures.length; slot++) {
            if (boundTextures[slot] === texture) {
                boundTextures[slot] = null;
            }
        }
    };
    proto.setInt = function (uniform, value) {
        const set = setInt.call(this, uniform, value);
        if (set) {
            SetSamplerUnit(uniform, value);
        }
        return set;
    };
    proto.setIntArray = function (uniform, array) {
        const set = setIntArray.call(this, uniform, array);
        if (set) {
            SetSamplerUnit(uniform, array.length === 1 ? array[0] : -1);
        }
        return set;
    };
    proto.setTextureArray = function (channel, uniform, textures, name) {
        setTextureArray.call(this, channel, uniform, textures, name);
        if (channel !== undefined && uniform) {
            SetSamplerUnit(uniform, textures.length === 1 ? this._textureUnits[0] : -1);
        }
    };
    proto._canDeferClear = function () {
        if (!this._tracksLazyClearBindings || this._rasterizerDiscard) {
            return false;
        }
        const renderTarget = this._currentRenderTarget;
        if (!renderTarget) {
            return this._currentFramebuffer === null;
        }
        // A target the engine resolves or generates the mipmaps of when it is unbound is read right then. A clear of an integer
        // target depends on the bound render target, which may be another one when the clear is issued.
        const texture = renderTarget.texture;
        return (!renderTarget.isMulti &&
            !renderTarget._MSAAFramebuffer &&
            this._currentFramebuffer === renderTarget._framebuffer &&
            !(texture && (texture.generateMipMaps || IsIntegerTextureFormat(texture.format))));
    };
    // The browser clears the drawing buffer of a canvas itself, after it has presented it, before the first draw of the next frame,
    // whatever framebuffer that draw goes to. If the frame starts with a clear of the canvas instead, that clear is the browser's.
    // So the clear of the canvas that starts a frame is issued at once, unless the drawing buffer is preserved: issued after the
    // draws of a render target, it would come on top of the browser's.
    proto._canDeferFrameClear = function () {
        return this._currentFramebuffer !== null || !!this._creationOptions.preserveDrawingBuffer;
    };
    proto._canMergeLazyClear = function () {
        return (this._lazyClearDepthMask === this._depthCullingState.depthMask &&
            this._lazyClearColorWrite === this.getColorWrite() &&
            this._lazyClearStencilMask === this._stencilState.mask &&
            !this._rasterizerDiscard);
    };
    proto._lazyClearCaptureState = function () {
        // The scissor test applies to a clear too: enableScissor and disableScissor issue the recorded clear
        this._lazyClearFramebuffer = this._currentFramebuffer;
        this._lazyClearDepthMask = this._depthCullingState.depthMask;
        this._lazyClearColorWrite = this.getColorWrite();
        this._lazyClearStencilMask = this._stencilState.mask;
        // A multiview render target keeps its attachments, two texture arrays, outside its textures: they are the resources
        // other render targets and textures are checked against
        const renderTarget = this._currentRenderTarget;
        if (renderTarget && (renderTarget._colorTextureArray || renderTarget._depthStencilTextureArray)) {
            this._lazyClearColorResource = renderTarget._colorTextureArray;
            this._lazyClearDepthResource = renderTarget._depthStencilTextureArray;
        }
    };
    proto._lazyClearBeforeBind = function (renderTarget, subTarget) {
        if (this._lazyClearTarget === renderTarget) {
            // A multiview render target attaches its texture arrays at every bind. If they were replaced since the clear was
            // recorded, the clear is the one of the arrays still attached: it is issued before the new ones are.
            const colorTextureArray = renderTarget._colorTextureArray;
            const depthStencilTextureArray = renderTarget._depthStencilTextureArray;
            if ((colorTextureArray || depthStencilTextureArray) &&
                (colorTextureArray !== this._lazyClearColorResource || depthStencilTextureArray !== this._lazyClearDepthResource)) {
                this._flushLazyClear();
                return;
            }
        }
        abstractBeforeBind.call(this, renderTarget, subTarget);
    };
    proto._lazyClearRecorded = function (depth, _stencil) {
        if (depth && this.useReverseDepthBuffer) {
            // as clearing does
            this._depthCullingState.depthFunc = this._gl.GEQUAL;
        }
    };
    proto._lazyClearSharesBuffersWith = function (target, renderTarget) {
        const depthStencilBuffer = target._depthStencilBuffer;
        if (depthStencilBuffer && depthStencilBuffer === renderTarget._depthStencilBuffer) {
            return true;
        }
        // the texture arrays of a multiview render target: another one can be created over the same arrays
        const colorTextureArray = renderTarget._colorTextureArray;
        const depthStencilTextureArray = renderTarget._depthStencilTextureArray;
        return ((!!colorTextureArray && (colorTextureArray === this._lazyClearColorResource || colorTextureArray === this._lazyClearDepthResource)) ||
            (!!depthStencilTextureArray && (depthStencilTextureArray === this._lazyClearColorResource || depthStencilTextureArray === this._lazyClearDepthResource)));
    };
    proto._lazyClearBeforeDraw = function () {
        if (this._lazyClearArmed && !this._rasterizerDiscard) {
            this._flushLazyClear();
            return;
        }
        const effect = this._currentEffect;
        if (!this._lazyClearTarget || !effect) {
            return;
        }
        // A sampler reads the texture bound to the target its type names (OpenGL ES 3.0, 2.12.6), on the unit its uniform is set to,
        // which may be another one than the last texture bound to that unit: both were captured before the draw (see
        // WebGLPipelineContext._samplerUnits). An array of samplers, or a sampler whose unit is unknown, is checked on every unit.
        const boundTextures = this._boundTexturesByTarget || [];
        const targetCount = TextureTargetCount;
        const unitCount = boundTextures.length / targetCount;
        const pipelineContext = effect._pipelineContext;
        const targets = pipelineContext && pipelineContext._samplerTargets;
        const units = pipelineContext && pipelineContext._samplerUnits;
        for (let sampler = 0; sampler < (targets ? targets.length : targetCount); sampler++) {
            const target = targets ? targets[sampler] & 3 : sampler;
            const unit = targets && targets[sampler] < 4 ? units[sampler] : -1;
            for (let index = unit < 0 ? 0 : unit; index < (unit < 0 ? unitCount : Math.min(unit + 1, unitCount)); index++) {
                const texture = boundTextures[index * targetCount + target];
                if (texture) {
                    this._flushLazyClearOfTexture(texture);
                    if (!this._lazyClearPending) {
                        return;
                    }
                }
            }
        }
    };
    proto._updateLazyClearArmed = function () {
        this._lazyClearArmed = this._currentFramebuffer === this._lazyClearFramebuffer;
    };
    proto._issueLazyClear = function (target, bound, color, depth, stencil, stencilClearValue) {
        const gl = this._gl;
        const framebuffer = this._currentFramebuffer;
        const renderTarget = this._currentRenderTarget;
        if (!bound) {
            // another framebuffer is bound: the clear is issued on its own, as it was before anything read or wrote its target
            this._bindUnboundFramebuffer(this._lazyClearFramebuffer);
        }
        // the clear is the one of its target, whatever the current render target is (its unbind callback runs with none)
        this._currentRenderTarget = target;
        // The clear is issued with the write masks it would have been issued with, and leaves the current ones as they are
        const depthCullingState = this._depthCullingState;
        const stencilState = this._stencilState;
        const depthMask = depthCullingState.depthMask;
        const depthFunc = depthCullingState.depthFunc;
        const colorWrite = this.getColorWrite();
        const stencilMask = stencilState.mask;
        depthCullingState.depthMask = this._lazyClearDepthMask;
        this.setColorWrite(this._lazyClearColorWrite);
        stencilState.mask = this._lazyClearStencilMask;
        if (this._rasterizerDiscard) {
            gl.disable(gl.RASTERIZER_DISCARD);
        }
        this._clearNow(color, true, depth, stencil, stencilClearValue);
        if (this._rasterizerDiscard) {
            gl.enable(gl.RASTERIZER_DISCARD);
        }
        depthCullingState.depthMask = depthMask;
        depthCullingState.depthFunc = depthFunc;
        this.setColorWrite(colorWrite);
        stencilState.mask = stencilMask;
        this._currentRenderTarget = renderTarget;
        if (!bound) {
            this._bindUnboundFramebuffer(framebuffer);
        }
    };
    proto._flushLazyClearOfResolve = function (rtWrapper, bufferBits) {
        const gl = this._gl;
        if (bufferBits & gl.COLOR_BUFFER_BIT && this._lazyClearHasColor) {
            const textures = rtWrapper.textures;
            for (let index = 0; textures && index < textures.length && this._lazyClearPending; index++) {
                this._flushLazyClearOfTexture(textures[index]);
            }
        }
        if (this._lazyClearPending && ((bufferBits & gl.DEPTH_BUFFER_BIT && this._lazyClearDepth) || (bufferBits & gl.STENCIL_BUFFER_BIT && this._lazyClearStencil))) {
            const depthStencilBuffer = rtWrapper._depthStencilBuffer;
            if (depthStencilBuffer && depthStencilBuffer === this._lazyClearTarget?._depthStencilBuffer) {
                this._flushLazyClear();
            }
            else {
                this._flushLazyClearOfTexture(rtWrapper._depthStencilTexture);
            }
        }
    };
}
