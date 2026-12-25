import { Matrix, Vector2 } from "../Maths/math.vector.pure";
import { VertexBuffer } from "../Buffers/buffer.pure";
import { SubMesh } from "../Meshes/subMesh.pure";
import { Material } from "../Materials/material";
import { ThinEffectLayer } from "./thinEffectLayer";
import { Constants } from "../Engines/constants";
import { Color4 } from "../Maths/math.color.pure";
import { ThinBlurPostProcess } from "core/PostProcesses/thinBlurPostProcess";
/**
 * @internal
 */
export class ThinGlowLayer extends ThinEffectLayer {
    /**
     * Gets the ldrMerge option.
     */
    get ldrMerge() {
        return this._options.ldrMerge;
    }
    /**
     * Sets the kernel size of the blur.
     */
    set blurKernelSize(value) {
        if (value === this._options.blurKernelSize) {
            return;
        }
        this._options.blurKernelSize = value;
        const effectiveKernel = this._getEffectiveBlurKernelSize();
        this._horizontalBlurPostprocess1.kernel = effectiveKernel;
        this._verticalBlurPostprocess1.kernel = effectiveKernel;
        this._horizontalBlurPostprocess2.kernel = effectiveKernel;
        this._verticalBlurPostprocess2.kernel = effectiveKernel;
    }
    /**
     * Gets the kernel size of the blur.
     */
    get blurKernelSize() {
        return this._options.blurKernelSize;
    }
    /**
     * Sets the glow intensity.
     */
    set intensity(value) {
        this._intensity = value;
    }
    /**
     * Gets the glow intensity.
     */
    get intensity() {
        return this._intensity;
    }
    /**
     * Instantiates a new glow Layer and references it to the scene.
     * @param name The name of the layer
     * @param scene The scene to use the layer in
     * @param options Sets of none mandatory options to use with the layer (see IGlowLayerOptions for more information)
     * @param dontCheckIfReady Specifies if the layer should disable checking whether all the post processes are ready (default: false). To save performance, this should be set to true and you should call `isReady` manually before rendering to the layer.
     */
    constructor(name, scene, options, dontCheckIfReady = false) {
        super(name, scene, false, dontCheckIfReady);
        this._intensity = 1.0;
        this._hasTrackedMergeBounds = false;
        this._hasVisibleEmissiveBounds = false;
        this._mergeBoundsFallback = false;
        this._inTrackedPass = false;
        this._trackedPassIndex = -1;
        this._trackedClearIsOwnBlack = false;
        this._pendingPreRenderOwnBlackClear = false;
        this._mergeMinX = Infinity;
        this._mergeMinY = Infinity;
        this._mergeMaxX = -Infinity;
        this._mergeMaxY = -Infinity;
        this._mergeBoundsMatrix = new Matrix();
        /** @internal */
        this._includedOnlyMeshes = [];
        /** @internal */
        this._excludedMeshes = [];
        this._meshesUsingTheirOwnMaterials = [];
        /** @internal */
        this._renderPassId = 0;
        /** @internal */
        this._multiviewTexturesAvailable = false;
        this.neutralColor = new Color4(0, 0, 0, 1);
        // Adapt options
        this._options = {
            mainTextureRatio: 0.5,
            mainTextureFixedSize: 0,
            mainTextureType: Constants.TEXTURETYPE_UNSIGNED_BYTE,
            mainTextureFormat: Constants.TEXTUREFORMAT_RGBA,
            blurKernelSize: 32,
            camera: null,
            renderingGroupId: -1,
            ldrMerge: false,
            alphaBlendingMode: Constants.ALPHA_ADD,
            excludeByDefault: false,
            ...options,
        };
        // Initialize the layer
        this._init(this._options);
        if (dontCheckIfReady) {
            // When dontCheckIfReady is true, we are in the new ThinXXX layer mode, so we must call _createTextureAndPostProcesses ourselves (it is called by EffectLayer otherwise)
            this._createTextureAndPostProcesses();
        }
    }
    /**
     * Gets the class name of the thin glow layer
     * @returns the string with the class name of the glow layer
     */
    getClassName() {
        return "GlowLayer";
    }
    async _importShadersAsync() {
        if (this._shaderLanguage === 1 /* ShaderLanguage.WGSL */) {
            await Promise.all([
                import("../ShadersWGSL/glowMapMerge.fragment"),
                import("../ShadersWGSL/glowMapMerge.vertex"),
                import("../ShadersWGSL/glowBlurPostProcess.fragment"),
            ]);
        }
        else {
            await Promise.all([import("../Shaders/glowMapMerge.fragment"), import("../Shaders/glowMapMerge.vertex"), import("../Shaders/glowBlurPostProcess.fragment")]);
        }
        await super._importShadersAsync();
    }
    getEffectName() {
        return ThinGlowLayer.EffectName;
    }
    /** @internal */
    _internalShouldRender() {
        if (this._options.excludeByDefault && !this._includedOnlyMeshes.length) {
            return false;
        }
        return super._internalShouldRender();
    }
    _supportsMultiviewCompose() {
        return true;
    }
    _areMultiviewTexturesReady() {
        return this._multiviewTexturesAvailable;
    }
    /** @internal */
    _createMultiviewMergeEffect() {
        let defines = "#define EMISSIVE\n#define MULTIVIEW\n";
        if (this._options.ldrMerge) {
            defines += "#define LDR\n";
        }
        return this._engine.createEffect("glowMapMerge", [VertexBuffer.PositionKind], ["offset", "mergeBounds"], ["textureSampler", "textureSampler2", "textureSamplerR", "textureSampler2R"], defines, undefined, undefined, undefined, undefined, this.shaderLanguage, this._shadersLoaded
            ? undefined
            : async () => {
                await this._importShadersAsync();
                this._shadersLoaded = true;
            });
    }
    _createMergeEffect() {
        let defines = "#define EMISSIVE \n";
        if (this._options.ldrMerge) {
            defines += "#define LDR \n";
        }
        // Effect
        return this._engine.createEffect("glowMapMerge", [VertexBuffer.PositionKind], ["offset", "mergeBounds"], ["textureSampler", "textureSampler2"], defines, undefined, undefined, undefined, undefined, this.shaderLanguage, this._shadersLoaded
            ? undefined
            : async () => {
                await this._importShadersAsync();
                this._shadersLoaded = true;
            });
    }
    _createTextureAndPostProcesses() {
        const previousPostProcesses = this._postProcesses;
        const effectiveKernel = this._getEffectiveBlurKernelSize();
        this._horizontalBlurPostprocess1 = new ThinBlurPostProcess("GlowLayerHBP1", this._scene.getEngine(), new Vector2(1.0, 0), effectiveKernel);
        this._verticalBlurPostprocess1 = new ThinBlurPostProcess("GlowLayerVBP1", this._scene.getEngine(), new Vector2(0, 1.0), effectiveKernel);
        this._horizontalBlurPostprocess2 = new ThinBlurPostProcess("GlowLayerHBP2", this._scene.getEngine(), new Vector2(1.0, 0), effectiveKernel);
        this._verticalBlurPostprocess2 = new ThinBlurPostProcess("GlowLayerVBP2", this._scene.getEngine(), new Vector2(0, 1.0), effectiveKernel);
        this._postProcesses = [this._horizontalBlurPostprocess1, this._verticalBlurPostprocess1, this._horizontalBlurPostprocess2, this._verticalBlurPostprocess2];
        this._hasTrackedMergeBounds = false;
        this._trackedClearIsOwnBlack = false;
        this._pendingPreRenderOwnBlackClear = false;
        // Dispose the previous wrappers (rebuilt by EffectLayer on size change) only after creating the new ones, so their compiled effects are reused
        for (const postProcess of previousPostProcesses) {
            postProcess.dispose();
        }
    }
    _getEffectiveBlurKernelSize() {
        return this._options.blurKernelSize / 2;
    }
    isReady(subMesh, useInstances) {
        const material = subMesh.getMaterial();
        const mesh = subMesh.getRenderingMesh();
        if (!material || !mesh) {
            return false;
        }
        const emissiveTexture = material.emissiveTexture;
        return super._isSubMeshReady(subMesh, useInstances, emissiveTexture);
    }
    _canRenderMesh(_mesh, _material) {
        return true;
    }
    _createObjectRenderer() {
        super._createObjectRenderer();
        this._objectRenderer.onBeforeRenderingManagerRenderObservable.add((passIndex) => {
            this._resetMergeBoundsTracking(passIndex);
        });
        this._objectRenderer.onAfterRenderingManagerRenderObservable.add(() => {
            this._finalizeMergeBoundsTracking();
        });
        this._objectRenderer.onFinishRenderingObservable.add(() => {
            this._inTrackedPass = false;
        });
    }
    /** @internal */
    _recordOwnClear(clearColor, isSoleClear) {
        this._trackedClearIsOwnBlack = this._inTrackedPass && this._trackedPassIndex === 0 && isSoleClear && clearColor.r === 0 && clearColor.g === 0 && clearColor.b === 0;
    }
    /** @internal */
    _recordPreRenderClear(clearColor, clearsColor) {
        // A fresh clear overwrote the layer texture, so any previously tracked bounds are stale
        // until the upcoming objectRenderer pass runs and consumes this clear state.
        this._hasTrackedMergeBounds = false;
        this._trackedClearIsOwnBlack = false;
        this._pendingPreRenderOwnBlackClear = clearsColor && clearColor.r === 0 && clearColor.g === 0 && clearColor.b === 0;
    }
    _hasQueuedBoundingBoxes() {
        const boundingBoxRenderer = this._scene._boundingBoxRenderer;
        return !!boundingBoxRenderer && boundingBoxRenderer.enabled && boundingBoxRenderer.renderList.length > 0;
    }
    _hasDispatchedParticles() {
        return this._objectRenderer.renderParticles && this._objectRenderer.renderingManager._hasDispatchedParticles();
    }
    _hasDispatchedSprites() {
        return this._objectRenderer.renderSprites && this._scene.spritesEnabled && this._objectRenderer.renderingManager._hasDispatchedSprites();
    }
    _hasDispatchedOrPendingSprites() {
        if (!this._objectRenderer.renderSprites || !this._scene.spritesEnabled) {
            return false;
        }
        const spriteManagers = this._objectRenderer.spriteManagerList ?? this._scene.spriteManagers;
        return (!!spriteManagers && spriteManagers.length > 0) || this._objectRenderer.renderingManager._hasDispatchedSprites();
    }
    _finalizeMergeBoundsTracking() {
        this._inTrackedPass = false;
        if (!this._mergeBoundsFallback && (this._hasQueuedBoundingBoxes() || this._hasDispatchedParticles() || this._hasDispatchedSprites())) {
            this._mergeBoundsFallback = true;
        }
    }
    _isMultiviewTarget() {
        const currentRT = this._engine._currentRenderTarget;
        if (currentRT && (currentRT.texture?.isMultiview || !!currentRT._colorTextureArray)) {
            return true;
        }
        const activeCamera = this._scene.activeCamera;
        return !!(activeCamera &&
            (activeCamera._renderingMultiview || !!activeCamera._multiviewTexture || (activeCamera.outputRenderTarget && activeCamera.outputRenderTarget.getViewCount() > 1)));
    }
    _isMultiEyeOrPartialViewport() {
        const camera = this._objectRenderer.activeCamera ?? this._scene.activeCamera;
        if (camera) {
            if (camera.isRigCamera ||
                !!camera.rigParent ||
                camera.cameraRigMode !== Constants.RIG_MODE_NONE ||
                (camera._rigCameras && camera._rigCameras.length > 0) ||
                camera._renderingMultiview ||
                !!camera._multiviewTexture ||
                (camera.outputRenderTarget && camera.outputRenderTarget.getViewCount() > 1)) {
                return true;
            }
            const cameraViewport = camera.viewport;
            if (cameraViewport && (cameraViewport.x !== 0 || cameraViewport.y !== 0 || cameraViewport.width !== 1 || cameraViewport.height !== 1)) {
                return true;
            }
        }
        const currentViewport = this._engine.currentViewport;
        if (currentViewport && (currentViewport.x !== 0 || currentViewport.y !== 0 || currentViewport.width !== 1 || currentViewport.height !== 1)) {
            return true;
        }
        return this._isMultiviewTarget();
    }
    _resetMergeBoundsTracking(passIndex) {
        this._inTrackedPass = true;
        this._trackedPassIndex = passIndex;
        this._hasTrackedMergeBounds = true;
        this._trackedClearIsOwnBlack = passIndex === 0 && this._pendingPreRenderOwnBlackClear;
        this._pendingPreRenderOwnBlackClear = false;
        this._hasVisibleEmissiveBounds = false;
        this._mergeMinX = Infinity;
        this._mergeMinY = Infinity;
        this._mergeMaxX = -Infinity;
        this._mergeMaxY = -Infinity;
        this._mergeBoundsFallback =
            passIndex !== 0 ||
                this._objectRenderer.customRenderFunction !== this._layerCustomRenderFunction ||
                this._scene.floatingOriginMode ||
                this._hasDispatchedParticles() ||
                this._hasDispatchedOrPendingSprites() ||
                this._hasQueuedBoundingBoxes() ||
                this._isMultiEyeOrPartialViewport();
    }
    _isValidLocalBounds(min, max) {
        return (isFinite(min.x) &&
            isFinite(min.y) &&
            isFinite(min.z) &&
            isFinite(max.x) &&
            isFinite(max.y) &&
            isFinite(max.z) &&
            min.x > -Number.MAX_VALUE &&
            min.y > -Number.MAX_VALUE &&
            min.z > -Number.MAX_VALUE &&
            max.x < Number.MAX_VALUE &&
            max.y < Number.MAX_VALUE &&
            max.z < Number.MAX_VALUE &&
            min.x <= max.x &&
            min.y <= max.y &&
            min.z <= max.z);
    }
    _boxCoversExtend(min, max, extendMin, extendMax) {
        return (min.x <= extendMin.x + 1e-4 &&
            min.y <= extendMin.y + 1e-4 &&
            min.z <= extendMin.z + 1e-4 &&
            max.x >= extendMax.x - 1e-4 &&
            max.y >= extendMax.y - 1e-4 &&
            max.z >= extendMax.z - 1e-4);
    }
    _onSubMeshRenderedToEffect(subMesh, renderingMesh, effectiveMesh, batch, usesCustomMaterial) {
        if (this._mergeBoundsFallback) {
            return;
        }
        if (usesCustomMaterial) {
            this._mergeBoundsFallback = true;
            return;
        }
        const glowIntensity = this.getEffectIntensity(renderingMesh);
        const color = this._emissiveTextureAndColor.color;
        if (glowIntensity === 0 || (color.r === 0 && color.g === 0 && color.b === 0)) {
            return;
        }
        const ownerMesh = subMesh.getMesh();
        const material = subMesh.getMaterial();
        const masterMesh = renderingMesh._masterMesh ?? ownerMesh._masterMesh;
        const positionBuffer = renderingMesh.getVertexBuffer(VertexBuffer.PositionKind);
        const boundingBias = renderingMesh.geometry?.boundingBias;
        if (subMesh.getReplacementMesh() !== null ||
            ownerMesh.alwaysSelectAsActiveMesh ||
            renderingMesh.alwaysSelectAsActiveMesh ||
            effectiveMesh.alwaysSelectAsActiveMesh ||
            !!masterMesh?.alwaysSelectAsActiveMesh ||
            ownerMesh._hasCustomBoundingInfo ||
            renderingMesh._hasCustomBoundingInfo ||
            effectiveMesh._hasCustomBoundingInfo ||
            !!masterMesh?._hasCustomBoundingInfo ||
            subMesh._hasCustomBoundingInfo ||
            !positionBuffer ||
            positionBuffer.isUpdatable() ||
            positionBuffer.getIsInstanced() ||
            (!!boundingBias && (boundingBias.x !== 0 || boundingBias.y !== 0)) ||
            renderingMesh.infiniteDistance ||
            effectiveMesh.infiniteDistance ||
            !!masterMesh?.infiniteDistance ||
            renderingMesh.hasThinInstances ||
            ownerMesh.hasThinInstances ||
            renderingMesh._instanceDataStorage.manualUpdate ||
            renderingMesh.useBones ||
            (renderingMesh.morphTargetManager !== null && renderingMesh.morphTargetManager.numInfluencers > 0) ||
            !!ownerMesh.bakedVertexAnimationManager?.isEnabled ||
            !!renderingMesh.bakedVertexAnimationManager?.isEnabled ||
            !!subMesh._indirectDrawBuffers?.get(this._engine.currentRenderPassId) ||
            (!!material && (material.pointsCloud || material.fillMode === Material.PointFillMode || material.fillMode === Material.PointListDrawMode))) {
            this._mergeBoundsFallback = true;
            return;
        }
        const visibleInstances = batch.visibleInstances[subMesh._id];
        if (visibleInstances && visibleInstances.length > 32) {
            this._mergeBoundsFallback = true;
            return;
        }
        const geometry = renderingMesh.geometry;
        const extend = geometry?.extend;
        if (!geometry || !extend || !this._isValidLocalBounds(extend.minimum, extend.maximum)) {
            this._mergeBoundsFallback = true;
            return;
        }
        let minX;
        let minY;
        let minZ;
        let maxX;
        let maxY;
        let maxZ;
        if (masterMesh) {
            // AbstractMesh.getBoundingInfo() and global SubMesh.getBoundingInfo() delegate to _masterMesh
            // for LOD meshes, whose local extents can differ from the LOD geometry actually drawn on the GPU.
            // Read the LOD mesh's own bounding info directly (resolving _boundingInfoIsDirty without delegating)
            // and verify it covers geometry.extend.
            const boundingInfo = renderingMesh._getOwnBoundingInfo();
            if (!boundingInfo ||
                boundingInfo.isLocked ||
                !this._isValidLocalBounds(boundingInfo.boundingBox.minimum, boundingInfo.boundingBox.maximum) ||
                !this._boxCoversExtend(boundingInfo.boundingBox.minimum, boundingInfo.boundingBox.maximum, extend.minimum, extend.maximum)) {
                this._mergeBoundsFallback = true;
                return;
            }
            const bb = boundingInfo.boundingBox;
            minX = bb.minimum.x;
            minY = bb.minimum.y;
            minZ = bb.minimum.z;
            maxX = bb.maximum.x;
            maxY = bb.maximum.y;
            maxZ = bb.maximum.z;
        }
        else if (subMesh.IsGlobal) {
            const boundingInfo = renderingMesh.getBoundingInfo();
            if (!boundingInfo ||
                boundingInfo.isLocked ||
                !this._isValidLocalBounds(boundingInfo.boundingBox.minimum, boundingInfo.boundingBox.maximum) ||
                !this._boxCoversExtend(boundingInfo.boundingBox.minimum, boundingInfo.boundingBox.maximum, extend.minimum, extend.maximum)) {
                this._mergeBoundsFallback = true;
                return;
            }
            const bb = boundingInfo.boundingBox;
            minX = bb.minimum.x;
            minY = bb.minimum.y;
            minZ = bb.minimum.z;
            maxX = bb.maximum.x;
            maxY = bb.maximum.y;
            maxZ = bb.maximum.z;
        }
        else {
            const subMeshBoundingInfo = subMesh.getBoundingInfo();
            const snapshot = subMesh._geometryBoundingSnapshot;
            if (!subMeshBoundingInfo ||
                subMeshBoundingInfo.isLocked ||
                subMesh.refreshBoundingInfo !== SubMesh.prototype.refreshBoundingInfo ||
                renderingMesh.isUnIndexed ||
                geometry._indexBufferIsUpdatable ||
                !snapshot ||
                snapshot.indexStart !== subMesh.indexStart ||
                snapshot.indexCount !== subMesh.indexCount ||
                snapshot.geometryId !== geometry.uniqueId ||
                snapshot.geometryVersion !== geometry._boundingSnapshotVersion ||
                !this._isValidLocalBounds(snapshot.minimum, snapshot.maximum) ||
                !this._isValidLocalBounds(subMeshBoundingInfo.boundingBox.minimum, subMeshBoundingInfo.boundingBox.maximum) ||
                !this._boxCoversExtend(subMeshBoundingInfo.boundingBox.minimum, subMeshBoundingInfo.boundingBox.maximum, snapshot.minimum, snapshot.maximum)) {
                this._mergeBoundsFallback = true;
                return;
            }
            const bb = subMeshBoundingInfo.boundingBox;
            minX = bb.minimum.x;
            minY = bb.minimum.y;
            minZ = bb.minimum.z;
            maxX = bb.maximum.x;
            maxY = bb.maximum.y;
            maxZ = bb.maximum.z;
        }
        const viewProjection = this._scene.getTransformMatrix();
        if (batch.renderSelf[subMesh._id]) {
            if (!this._accumulateProjectedBounds(minX, minY, minZ, maxX, maxY, maxZ, effectiveMesh.getWorldMatrix(), viewProjection)) {
                this._mergeBoundsFallback = true;
                return;
            }
        }
        if (visibleInstances) {
            for (let i = 0; i < visibleInstances.length; i++) {
                const instance = visibleInstances[i];
                if (instance.alwaysSelectAsActiveMesh ||
                    instance._hasCustomBoundingInfo ||
                    instance.infiniteDistance ||
                    !this._accumulateProjectedBounds(minX, minY, minZ, maxX, maxY, maxZ, instance._getWorldMatrixForLOD(renderingMesh), viewProjection)) {
                    this._mergeBoundsFallback = true;
                    return;
                }
            }
        }
    }
    _accumulateProjectedBounds(minX, minY, minZ, maxX, maxY, maxZ, world, viewProjection) {
        world.multiplyToRef(viewProjection, this._mergeBoundsMatrix);
        const m = this._mergeBoundsMatrix.m;
        let boxMinX = Infinity;
        let boxMinY = Infinity;
        let boxMaxX = -Infinity;
        let boxMaxY = -Infinity;
        for (let i = 0; i < 8; i++) {
            const x = (i & 1) === 0 ? minX : maxX;
            const y = (i & 2) === 0 ? minY : maxY;
            const z = (i & 4) === 0 ? minZ : maxZ;
            const w = x * m[3] + y * m[7] + z * m[11] + m[15];
            if (!(w > 1e-4)) {
                return false;
            }
            const invW = 1 / w;
            const ndcX = (x * m[0] + y * m[4] + z * m[8] + m[12]) * invW;
            const ndcY = (x * m[1] + y * m[5] + z * m[9] + m[13]) * invW;
            if (!isFinite(ndcX) || !isFinite(ndcY)) {
                return false;
            }
            if (ndcX < boxMinX) {
                boxMinX = ndcX;
            }
            if (ndcX > boxMaxX) {
                boxMaxX = ndcX;
            }
            if (ndcY < boxMinY) {
                boxMinY = ndcY;
            }
            if (ndcY > boxMaxY) {
                boxMaxY = ndcY;
            }
        }
        if (boxMaxX < -1.0001 || boxMinX > 1.0001 || boxMaxY < -1.0001 || boxMinY > 1.0001) {
            return true;
        }
        const clampedMinX = boxMinX < -1 ? -1 : boxMinX;
        const clampedMaxX = boxMaxX > 1 ? 1 : boxMaxX;
        const clampedMinY = boxMinY < -1 ? -1 : boxMinY;
        const clampedMaxY = boxMaxY > 1 ? 1 : boxMaxY;
        if (clampedMinX < this._mergeMinX) {
            this._mergeMinX = clampedMinX;
        }
        if (clampedMaxX > this._mergeMaxX) {
            this._mergeMaxX = clampedMaxX;
        }
        if (clampedMinY < this._mergeMinY) {
            this._mergeMinY = clampedMinY;
        }
        if (clampedMaxY > this._mergeMaxY) {
            this._mergeMaxY = clampedMaxY;
        }
        this._hasVisibleEmissiveBounds = true;
        // Once the unpadded bounds already cover >= 90% of NDC area (4.0), _setTightMergeBounds will snap
        // back to fullscreen anyway — stop projecting remaining emitters in dense scenes.
        if ((this._mergeMaxX - this._mergeMinX) * (this._mergeMaxY - this._mergeMinY) >= 3.6) {
            return false;
        }
        return true;
    }
    _isAdditiveNoOpOnZero() {
        const mode = this._engine.getAlphaMode();
        if (mode !== Constants.ALPHA_ADD && mode !== Constants.ALPHA_ONEONE) {
            return false;
        }
        const alphaState = this._engine.alphaState;
        const rgbEq = alphaState._blendEquationParameters[0];
        const alphaEq = alphaState._blendEquationParameters[1];
        if ((rgbEq !== null && rgbEq !== undefined && rgbEq !== Constants.GL_ALPHA_EQUATION_ADD) ||
            (alphaEq !== null && alphaEq !== undefined && alphaEq !== Constants.GL_ALPHA_EQUATION_ADD)) {
            return false;
        }
        const srcRGB = alphaState._blendFunctionParameters[0];
        const dstRGB = alphaState._blendFunctionParameters[1];
        const srcA = alphaState._blendFunctionParameters[2];
        const dstA = alphaState._blendFunctionParameters[3];
        if (srcRGB !== null && srcRGB !== undefined && ((srcRGB !== 1 && srcRGB !== Constants.GL_ALPHA_FUNCTION_SRC_ALPHA) || dstRGB !== 1 || srcA !== 0 || dstA !== 1)) {
            return false;
        }
        // ThinNativeEngine tracks blend equations in _alphaEquation without populating alphaState._blendEquationParameters.
        if ((rgbEq === null || rgbEq === undefined) && (alphaEq === null || alphaEq === undefined)) {
            const eq = this._engine._alphaEquation[0];
            if (eq !== -1 && eq !== Constants.ALPHA_EQUATION_ADD) {
                return false;
            }
        }
        return true;
    }
    _setTightMergeBounds(effect) {
        const hbp1 = this._horizontalBlurPostprocess1;
        const vbp1 = this._verticalBlurPostprocess1;
        const hbp2 = this._horizontalBlurPostprocess2;
        const vbp2 = this._verticalBlurPostprocess2;
        if (!hbp1 || !vbp1 || !hbp2 || !vbp2) {
            return false;
        }
        const w1 = hbp1.textureWidth;
        const h1 = vbp1.textureHeight;
        const w2 = hbp2.textureWidth;
        const h2 = vbp2.textureHeight;
        if (!(w1 > 0 && h1 > 0 && w2 > 0 && h2 > 0)) {
            return false;
        }
        // ThinBlurPostProcess._nearestBestKernel(ideal) is bounded above by max(round(ideal) + 2, 3),
        // so (maxKernel - 1) * 0.5 upper-bounds the farthest blur sample offset in texels.
        const r1x = (Math.max(Math.round(hbp1.kernel) + 2, 3) - 1) * 0.5 * Math.abs(hbp1.direction.x);
        const r1y = (Math.max(Math.round(vbp1.kernel) + 2, 3) - 1) * 0.5 * Math.abs(vbp1.direction.y);
        const r2x = (Math.max(Math.round(hbp2.kernel) + 2, 3) - 1) * 0.5 * Math.abs(hbp2.direction.x);
        const r2y = (Math.max(Math.round(vbp2.kernel) + 2, 3) - 1) * 0.5 * Math.abs(vbp2.direction.y);
        // Conservative UV support radius across main rasterization + 2 blur levels + bilinear taps.
        // Multiply by 2 to convert UV [0, 1] radius to NDC [-1, 1] radius.
        const padNdcX = 2 * ((r1x + 3) / w1 + (r2x + 1.5) / w2);
        const padNdcY = 2 * ((r1y + 3) / h1 + (r2y + 1.5) / h2);
        const minX = Math.max(-1, this._mergeMinX - padNdcX);
        const maxX = Math.min(1, this._mergeMaxX + padNdcX);
        const minY = Math.max(-1, this._mergeMinY - padNdcY);
        const maxY = Math.min(1, this._mergeMaxY + padNdcY);
        const halfW = (maxX - minX) * 0.5;
        const halfH = (maxY - minY) * 0.5;
        if (!(halfW > 0 && halfH > 0) || halfW * halfH >= 0.9) {
            return false;
        }
        effect.setFloat4("mergeBounds", halfW - 1, halfH - 1, (minX + maxX) * 0.5, (minY + maxY) * 0.5);
        return true;
    }
    _internalCompose(effect) {
        this._inTrackedPass = false;
        // Texture
        this.bindTexturesForCompose(effect);
        effect.setFloat("offset", this._intensity);
        const canUseTightBounds = this._hasTrackedMergeBounds &&
            this._trackedClearIsOwnBlack &&
            isFinite(this._intensity) &&
            !this._engine.snapshotRendering &&
            !this._isMultiviewTarget() &&
            this._isAdditiveNoOpOnZero();
        if (canUseTightBounds && !this._mergeBoundsFallback) {
            if (!this._hasVisibleEmissiveBounds) {
                return;
            }
            if (!this._setTightMergeBounds(effect)) {
                effect.setFloat4("mergeBounds", 0, 0, 0, 0);
            }
        }
        else {
            effect.setFloat4("mergeBounds", 0, 0, 0, 0);
        }
        // Cache
        const engine = this._engine;
        const previousStencilBuffer = engine.getStencilBuffer();
        // Draw order
        engine.setStencilBuffer(false);
        engine.drawElementsType(Material.TriangleFillMode, 0, 6);
        // Draw order
        engine.setStencilBuffer(previousStencilBuffer);
    }
    _setEmissiveTextureAndColor(mesh, subMesh, material) {
        let textureLevel = 1.0;
        if (this.customEmissiveTextureSelector) {
            this._emissiveTextureAndColor.texture = this.customEmissiveTextureSelector(mesh, subMesh, material);
        }
        else {
            if (material) {
                this._emissiveTextureAndColor.texture = material.emissiveTexture;
                if (this._emissiveTextureAndColor.texture) {
                    textureLevel = this._emissiveTextureAndColor.texture.level;
                }
            }
            else {
                this._emissiveTextureAndColor.texture = null;
            }
        }
        if (this.customEmissiveColorSelector) {
            this.customEmissiveColorSelector(mesh, subMesh, material, this._emissiveTextureAndColor.color);
        }
        else {
            if (material.emissiveColor) {
                const emissiveIntensity = material.emissiveIntensity ?? 1;
                textureLevel *= emissiveIntensity;
                this._emissiveTextureAndColor.color.set(material.emissiveColor.r * textureLevel, material.emissiveColor.g * textureLevel, material.emissiveColor.b * textureLevel, material.alpha);
            }
            else {
                this._emissiveTextureAndColor.color.set(this.neutralColor.r, this.neutralColor.g, this.neutralColor.b, this.neutralColor.a);
            }
        }
    }
    _shouldRenderMesh(mesh) {
        return this.hasMesh(mesh);
    }
    _addCustomEffectDefines(defines) {
        defines.push("#define GLOW");
    }
    /**
     * Add a mesh in the exclusion list to prevent it to impact or being impacted by the glow layer.
     * This will not have an effect if meshes are excluded by default (see setExcludedByDefault).
     * @param mesh The mesh to exclude from the glow layer
     */
    addExcludedMesh(mesh) {
        if (this._excludedMeshes.indexOf(mesh.uniqueId) === -1) {
            this._excludedMeshes.push(mesh.uniqueId);
        }
    }
    /**
     * Remove a mesh from the exclusion list to let it impact or being impacted by the glow layer.
     * This will not have an effect if meshes are excluded by default (see setExcludedByDefault).
     * @param mesh The mesh to remove
     */
    removeExcludedMesh(mesh) {
        const index = this._excludedMeshes.indexOf(mesh.uniqueId);
        if (index !== -1) {
            this._excludedMeshes.splice(index, 1);
        }
    }
    /**
     * Add a mesh in the inclusion list to impact or being impacted by the glow layer.
     * @param mesh The mesh to include in the glow layer
     */
    addIncludedOnlyMesh(mesh) {
        if (this._includedOnlyMeshes.indexOf(mesh.uniqueId) === -1) {
            this._includedOnlyMeshes.push(mesh.uniqueId);
        }
    }
    /**
     * Remove a mesh from the Inclusion list to prevent it to impact or being impacted by the glow layer.
     * @param mesh The mesh to remove
     */
    removeIncludedOnlyMesh(mesh) {
        const index = this._includedOnlyMeshes.indexOf(mesh.uniqueId);
        if (index !== -1) {
            this._includedOnlyMeshes.splice(index, 1);
        }
    }
    /**
     * Set the excluded by default option.
     * If true, all meshes will be excluded by default unless they are added to the inclusion list.
     * @param value The boolean value to set the excluded by default option to
     */
    setExcludedByDefault(value) {
        this._options.excludeByDefault = value;
    }
    hasMesh(mesh) {
        if (!super.hasMesh(mesh)) {
            return false;
        }
        // Included Mesh
        if (this._includedOnlyMeshes.length) {
            return this._includedOnlyMeshes.indexOf(mesh.uniqueId) !== -1;
        }
        // Excluded Mesh
        if (this._excludedMeshes.length) {
            return this._excludedMeshes.indexOf(mesh.uniqueId) === -1;
        }
        return true;
    }
    _useMeshMaterial(mesh) {
        // Specific case of material supporting glow directly
        if (mesh.material?._supportGlowLayer) {
            return true;
        }
        if (this._meshesUsingTheirOwnMaterials.length == 0) {
            return false;
        }
        return this._meshesUsingTheirOwnMaterials.indexOf(mesh.uniqueId) > -1;
    }
    /**
     * Add a mesh to be rendered through its own material and not with emissive only.
     * @param mesh The mesh for which we need to use its material
     */
    referenceMeshToUseItsOwnMaterial(mesh) {
        mesh.resetDrawCache(this._renderPassId);
        this._meshesUsingTheirOwnMaterials.push(mesh.uniqueId);
        mesh.onDisposeObservable.add(() => {
            this._disposeMesh(mesh);
        });
    }
    /**
     * Remove a mesh from being rendered through its own material and not with emissive only.
     * @param mesh The mesh for which we need to not use its material
     * @param renderPassId The render pass id used when rendering the mesh
     */
    unReferenceMeshFromUsingItsOwnMaterial(mesh, renderPassId) {
        let index = this._meshesUsingTheirOwnMaterials.indexOf(mesh.uniqueId);
        while (index >= 0) {
            this._meshesUsingTheirOwnMaterials.splice(index, 1);
            index = this._meshesUsingTheirOwnMaterials.indexOf(mesh.uniqueId);
        }
        mesh.resetDrawCache(renderPassId);
    }
    /** @internal */
    _disposeMesh(mesh) {
        this.removeIncludedOnlyMesh(mesh);
        this.removeExcludedMesh(mesh);
    }
}
/**
 * Effect Name of the layer.
 */
ThinGlowLayer.EffectName = "GlowLayer";
/**
 * The default blur kernel size used for the glow.
 */
ThinGlowLayer.DefaultBlurKernelSize = 32;
