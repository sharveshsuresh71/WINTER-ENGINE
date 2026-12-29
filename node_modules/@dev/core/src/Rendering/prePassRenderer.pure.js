/** This file must only contain pure code and pure imports */
import { PrePassRenderTarget } from "../Materials/Textures/prePassRenderTarget";
import { Constants } from "../Engines/constants";
import { PostProcess } from "../PostProcesses/postProcess.pure";
import { _WarnImport } from "../Misc/devTools";
import { Color4 } from "../Maths/math.color.pure";
import { Material } from "../Materials/material.pure";
import { ChangesPrePassLayout, CollectPlannedPostProcesses, CountsIn, CreatePrePassTexturePlan, FollowsPlannedCameras, GetPlannedCamera, GetPlannedCameraCount, GetPlannedPostProcesses, HasCameraListedEntry, IsListedBy, IsPlannedWith, KeepsSizedState, PlannedCamerasKeepSizedState, PlanPrePassTexture, ReleaseManualRenders, ReleasePrePassTarget, ReleasePrePassTextures, } from "./prePassTexturePlan";
import { Observable } from "../Misc/observable";
import { GeometryBufferRenderer } from "../Rendering/geometryBufferRenderer.pure";
import { RegisterPrePassRendererSceneComponent } from "./prePassRendererSceneComponent.pure";
import { RegisterGeometryBufferRendererSceneComponent } from "./geometryBufferRendererSceneComponent.pure";
function GetCameraOutput(scene, camera) {
    // The composition shader is single-view. A multiview attachment requires a view-aware pass.
    const output = scene._getSettledCameraOutputRenderTarget ? scene._getSettledCameraOutputRenderTarget(camera) : camera?.outputRenderTarget;
    return !camera?._multiviewTexture && output?.getViewCount() === 1 && output.renderTarget ? output : null;
}
/**
 * What the post-processes of a render target need from the prepass: their prepass effects, by name and textures, and whether they include image
 * processing. Filled again in place at each check, so that requirements are compared without allocating.
 */
class PrePassTargetRequirement {
    constructor() {
        /** Whether the post-processes include image processing */
        this.hasImageProcessing = false;
        /** The number of distinct prepass effects */
        this.effectCount = 0;
        /** The names of the effects, of which the first `effectCount` are used */
        this.effectNames = [];
        /** The textures of effect i are those of `textures` from `textureStarts[i]` to `textureStarts[i + 1]`. */
        this.textureStarts = [0];
        /** The textures of the effects, one effect after the other, of which the first `textureStarts[effectCount]` are used */
        this.textures = [];
    }
    /**
     * Sets the requirement of post-processes. The attachments do not depend on the order of the post-processes, so it is ignored.
     * @param postProcesses The post-processes of a render target
     * @returns true if the post-processes need a prepass effect or image processing
     */
    set(postProcesses) {
        this.hasImageProcessing = false;
        this.effectCount = 0;
        if (postProcesses) {
            for (let i = 0; i < postProcesses.length; i++) {
                const postProcess = postProcesses[i];
                const configuration = postProcess?._prePassEffectConfiguration;
                if (configuration) {
                    if (!this.hasEffect(configuration.name, configuration.texturesRequired)) {
                        // The arrays are overwritten rather than emptied, to keep their storage.
                        let textureCount = this.textureStarts[this.effectCount];
                        this.effectNames[this.effectCount] = configuration.name;
                        for (let j = 0; j < configuration.texturesRequired.length; j++) {
                            this.textures[textureCount++] = configuration.texturesRequired[j];
                        }
                        this.effectCount++;
                        this.textureStarts[this.effectCount] = textureCount;
                    }
                }
                else if (postProcess?.getClassName() === "ImageProcessingPostProcess") {
                    this.hasImageProcessing = true;
                }
            }
        }
        return this.hasImageProcessing || this.effectCount > 0;
    }
    /**
     * Checks if the requirement includes an effect with the given name and textures, in the same order.
     * @param name The name of the effect
     * @param textures The array holding the textures of the effect
     * @param start The index of the first texture of the effect in that array
     * @param end The index after the last texture of the effect in that array
     * @returns true if the effect is included
     */
    hasEffect(name, textures, start = 0, end = textures.length) {
        for (let i = 0; i < this.effectCount; i++) {
            const ownStart = this.textureStarts[i];
            if (this.effectNames[i] !== name || this.textureStarts[i + 1] - ownStart !== end - start) {
                continue;
            }
            let j = 0;
            while (start + j < end && this.textures[ownStart + j] === textures[start + j]) {
                j++;
            }
            if (start + j === end) {
                return true;
            }
        }
        return false;
    }
    /**
     * Checks if another requirement is the same as this one.
     * @param other The other requirement
     * @returns true if both have the same image processing and the same effects, in any order
     */
    equals(other) {
        if (this.hasImageProcessing !== other.hasImageProcessing || this.effectCount !== other.effectCount) {
            return false;
        }
        // The effects of a requirement are distinct, so the same count and inclusion make the same set.
        for (let i = 0; i < other.effectCount; i++) {
            if (!this.hasEffect(other.effectNames[i], other.textures, other.textureStarts[i], other.textureStarts[i + 1])) {
                return false;
            }
        }
        return true;
    }
}
/**
 * Renders a pre pass of the scene
 * This means every mesh in the scene will be rendered to a render target texture
 * And then this texture will be composited to the rendering canvas with post processes
 * It is necessary for effects like subsurface scattering or deferred shading
 */
export class PrePassRenderer {
    /**
     * Indicates if the prepass renderer is generating normals in world space or camera space (default: camera space)
     */
    get generateNormalsInWorldSpace() {
        return this._generateNormalsInWorldSpace;
    }
    set generateNormalsInWorldSpace(value) {
        if (this._generateNormalsInWorldSpace === value) {
            return;
        }
        this._generateNormalsInWorldSpace = value;
        this._markAllMaterialsAsPrePassDirty();
    }
    /**
     * Returns the index of a texture in the multi render target texture array.
     * @param type Texture type
     * @returns The index
     */
    getIndex(type) {
        return this._textureIndices[type];
    }
    /**
     * How many samples are used for MSAA of the scene render target
     */
    get samples() {
        return this.defaultRT.samples;
    }
    set samples(n) {
        for (let i = 0; i < this._sceneTargets.length; i++) {
            this._sceneTargets[i].samples = n;
        }
    }
    /**
     * If set to true (default: false), the depth texture will be cleared with the depth value corresponding to the far plane (1 in normal mode, 0 in reverse depth buffer mode)
     * If set to false, the depth texture is always cleared with 0.
     */
    get useSpecificClearForDepthTexture() {
        return this._useSpecificClearForDepthTexture;
    }
    set useSpecificClearForDepthTexture(value) {
        if (this._useSpecificClearForDepthTexture === value) {
            return;
        }
        this._useSpecificClearForDepthTexture = value;
        this._isDirty = true;
    }
    /**
     * @returns the prepass render target for the rendering pass.
     * If we are currently rendering a render target, it returns the PrePassRenderTarget
     * associated with that render target. Otherwise, it returns the PrePassRenderTarget of the scene
     * for the camera being rendered (the default one, unless the output of the camera has another size)
     */
    getRenderTarget() {
        return this._currentTarget;
    }
    /**
     * @internal
     * Managed by the scene component
     * @param prePassRenderTarget the prepass target of the render target texture about to be rendered, or null for the scene
     * @param camera the camera about to render the scene (none when the scene starts a new render)
     */
    _setRenderTarget(prePassRenderTarget, camera) {
        if (prePassRenderTarget) {
            this._currentTarget = prePassRenderTarget;
            if (prePassRenderTarget.renderTargetTexture && this._plan) {
                this._onTextureRender(prePassRenderTarget, this._plan);
            }
        }
        else if (camera) {
            this._engine.currentRenderPassId = this._scene._getColorRenderPassId ? this._scene._getColorRenderPassId(camera) : this._scene._getCameraRenderPassId(camera);
            // (the target is selected for the up to date state of the prepass)
            if (this._isDirty) {
                this._update();
            }
            this._currentTarget = this._enabled && !this._sceneTargetSuspended && this.defaultRT.enabled ? (this._lastSceneTarget = this._getSceneTarget(camera)) : this.defaultRT;
        }
        else {
            if (this._sceneRenderFrameId !== this._scene.getFrameId()) {
                this._sceneRenderId++;
                this._sceneRenderFrameId = this._scene.getFrameId();
                this._sweepSceneTargets();
                this._planRenderTargets();
            }
            this._currentTarget = this.defaultRT;
            // The render pass the camera draws its materials with, as set when it starts rendering: that of its output render target, if it has one.
            const camera = this._scene.activeCamera;
            this._engine.currentRenderPassId = this._scene._getColorRenderPassId
                ? this._scene._getColorRenderPassId(camera)
                : camera
                    ? this._scene._getCameraRenderPassId(camera)
                    : this._currentTarget.renderPassId;
        }
    }
    /**
     * Returns true if the currently rendered prePassRenderTarget is the one
     * associated with the scene.
     */
    get currentRTisSceneRT() {
        return !this._currentTarget.renderTargetTexture;
    }
    /**
     * @internal
     * The target of the scene for the camera being rendered. While a render target texture is rendered, the target of the scene that a
     * camera rendered through last: what the single target of the scene held when every camera rendered through it.
     */
    get _sceneRT() {
        return this._currentTarget.renderTargetTexture ? (this._lastSceneTarget ?? this.defaultRT) : this._currentTarget;
    }
    // True if every pass renders the prepass at the size of the canvas: the geometry buffer and depth peeling renderers share textures of
    // the prepass with buffers they create at the size of the canvas (or of the bound target, which then must keep that size)
    get _keepsCanvasSize() {
        return !!this._geometryBuffer || (this._scene.useOrderIndependentTransparency && !!this._scene._depthPeelingRenderer);
    }
    /**
     * @internal
     * @param target the prepass target of a render target texture
     * @returns true if that prepass keeps the size of the canvas rather than taking the size of the texture: renderers share its textures
     * (see _keepsCanvasSize), or a post-process it renders, with its camera or with a camera scheduling it, keeps state sized from its input
     */
    _keepsCanvasSizeFor(target) {
        if (this._keepsCanvasSize || KeepsSizedState(this._getPostProcessesSource(target))) {
            return true;
        }
        // A texture rendering the post-processes of the camera drawing it: those of every camera it is planned with (each eye of a rig camera)
        return !!this._plan && FollowsPlannedCameras(target) && PlannedCamerasKeepSizedState(this._plan, target, this._sceneRenderId, this._sceneTextureCamera);
    }
    // The camera the scene renders its render targets with, before its cameras (the camera left active by its previous render): for a
    // texture of the scene without a camera of its own that has not rendered yet (see GetPlannedCamera)
    get _sceneTextureCamera() {
        const cameras = this._scene.activeCameras;
        return cameras?.length ? cameras[cameras.length - 1] : this._scene.activeCamera;
    }
    /**
     * Plans the render targets of the scene and of the cameras about to be rendered, known before any camera draws: their prepass targets
     * exist from then on (the layout they add is in place before the first camera draws), and they count in exactly the renders they are
     * listed in. Once per render of the scene: loops over these lists (empty for most cameras), allocating nothing once the targets exist.
     * @param update whether to apply a changed plan immediately via _updateForPlan
     * @param cameraRenderTargetsOnly when true, preserve the completed scene.customRenderTargets plan and only rescan camera-local customRenderTargets
     */
    _planRenderTargets(update = true, cameraRenderTargetsOnly = false) {
        const scene = this._scene;
        if (scene.frameGraph) {
            // (the frame graph renders the cameras: the scene schedules nothing for them)
            this._plannedCameraListCount = 0;
            if (this._plan) {
                ReleasePrePassTextures(this._plan, Infinity, null);
            }
            return;
        }
        this._cameraListScanId++;
        this._plannedCameraListCount = 0;
        if (scene.renderTargetsEnabled) {
            if (!cameraRenderTargetsOnly) {
                this._planRenderTargetList(scene.customRenderTargets, null);
            }
            this._scanCameraListedRenderTargets(false);
        }
        if (this._plan) {
            ReleasePrePassTextures(this._plan, this._sceneRenderId, this._sceneTextureCamera, undefined, this._cameraListScanId);
            if (update) {
                this._updateForPlan();
            }
        }
    }
    _scanCameraListedRenderTargets(advanceScanId = true) {
        if (advanceScanId) {
            this._cameraListScanId++;
            this._plannedCameraListCount = 0;
        }
        const scene = this._scene;
        if (!scene.renderTargetsEnabled) {
            return;
        }
        const cameras = scene.activeCameras;
        const count = cameras?.length || (scene.activeCamera ? 1 : 0);
        for (let i = 0; i < count; i++) {
            const camera = cameras?.length ? cameras[i] : scene.activeCamera;
            // (the render targets of a rig camera are rendered with each of its eyes)
            this._planRenderTargetList(camera.customRenderTargets, camera);
            for (let j = 0; j < camera._rigCameras.length; j++) {
                this._planRenderTargetList(camera._rigCameras[j].customRenderTargets, camera._rigCameras[j]);
            }
        }
    }
    /**
     * Reports whether any active camera's `customRenderTargets` list differs from the last prepass scan
     * for this frame, without allocating or mutating plan state.
     * @internal
     */
    _hasCameraListedRenderTargetChanges() {
        const scene = this._scene;
        if (scene.frameGraph) {
            return false;
        }
        if (!scene.renderTargetsEnabled) {
            return this._plannedCameraListCount > 0;
        }
        const plan = this._plan;
        const cameras = scene.activeCameras;
        const count = cameras?.length || (scene.activeCamera ? 1 : 0);
        let listedCount = 0;
        for (let i = 0; i < count; i++) {
            const camera = cameras?.length ? cameras[i] : scene.activeCamera;
            const mainCount = this._countMatchingCameraListedTextures(camera.customRenderTargets, camera, plan);
            if (mainCount < 0) {
                return true;
            }
            listedCount += mainCount;
            for (let j = 0; j < camera._rigCameras.length; j++) {
                const rigCamera = camera._rigCameras[j];
                const rigCount = this._countMatchingCameraListedTextures(rigCamera.customRenderTargets, rigCamera, plan);
                if (rigCount < 0) {
                    return true;
                }
                listedCount += rigCount;
            }
        }
        return listedCount !== this._plannedCameraListCount;
    }
    _isExhaustedRenderOnceTexture(texture) {
        return texture.refreshRate <= 0 && texture.currentRefreshId !== -1 && !this._engine.snapshotRendering;
    }
    _countMatchingCameraListedTextures(textures, camera, plan) {
        let count = 0;
        for (let i = 0; i < textures.length; i++) {
            const texture = textures[i];
            if (texture.noPrePassRenderer || this._isExhaustedRenderOnceTexture(texture)) {
                continue;
            }
            const target = texture._prePassRenderTarget;
            if (!target) {
                return -1;
            }
            if (!plan || !HasCameraListedEntry(plan, target, this._sceneRenderId, camera, this._cameraListScanId)) {
                return -1;
            }
            count++;
        }
        return count;
    }
    _planRenderTargetList(textures, camera) {
        for (let i = 0; i < textures.length; i++) {
            if (this._planTexture(textures[i], camera, this._sceneRenderId, false) && camera) {
                this._plannedCameraListCount++;
            }
        }
    }
    // (a texture rendering the post-processes of the camera drawing it takes the layout of those of every camera scheduling it: updated
    // when they change, not in steady frames)
    _updateForPlan() {
        if (!this._plan.changed || this._isUpdating) {
            return;
        }
        if (this._enabled) {
            this._update(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, false, true);
        }
        else if (!this._isDirty) {
            // A clean disabled prepass stays as it is, without updating the materials, if no planned render target needs it and the
            // other render targets and the materials need what they needed at the last update.
            if (this._hasStaleRequirements) {
                this._update(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, false, true);
                return;
            }
            while (this._cameraRequirements.length < this.renderTargets.length) {
                this._cameraRequirements.push(null);
            }
            if (!this._meetsRequirements(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, true)) {
                this._update(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, false, true);
            }
            else {
                this._usedPlanForUpdate = true;
                this._plan.changed = false;
            }
        }
    }
    /**
     * @internal
     * Plans the render target textures that the scene schedules for a camera besides the listed ones (through the materials of the meshes
     * it sees, its environment texture, scene components): called with the list the scene renders for the camera, before they render and
     * before the camera draws, whether or not they render in this frame (refresh rate). They replace the ones this camera scheduled in the
     * previous render, which the cameras drawn before it in this render still count (they are known only now).
     * @param camera the camera being rendered
     * @param renderTargets the render target textures the scene renders for this camera
     */
    _gatherRenderTargets(camera, renderTargets) {
        if (this._scene.renderTargetsEnabled) {
            // Record non-list participation (materials and scene environmentTexture) even while the texture is also
            // listed in camera.customRenderTargets, so removing the list entry on a later frame preserves the live gather lifetime.
            const materialRenderTargets = this._scene._materialsRenderTargets;
            for (let i = 0; i < materialRenderTargets.length; i++) {
                this._planTexture(materialRenderTargets.data[i], camera, this._sceneRenderId + 1, true);
            }
            const environmentTexture = this._scene.environmentTexture;
            if (environmentTexture && environmentTexture.isRenderTarget) {
                this._planTexture(environmentTexture, camera, this._sceneRenderId + 1, true);
            }
            for (let i = 0; i < renderTargets.length; i++) {
                const texture = renderTargets.data[i];
                const target = texture._prePassRenderTarget;
                // (a listed-only texture counts in exactly the renders it is listed in, see _planRenderTargets: found among the entries of its target)
                if (!target || !this._plan || !IsListedBy(this._plan, target, this._sceneRenderId, camera)) {
                    this._planTexture(texture, camera, this._sceneRenderId + 1, true);
                }
            }
        }
        if (this._plan) {
            ReleasePrePassTextures(this._plan, this._sceneRenderId + 1, this._sceneTextureCamera, camera);
            this._updateForPlan();
        }
    }
    _planTexture(texture, camera, last, gathered) {
        if (texture.noPrePassRenderer || this._isExhaustedRenderOnceTexture(texture)) {
            // A texture rendered once that has rendered keeps its result without rendering again until its refresh counter is reset: it no
            // longer takes part (read without advancing its scheduler). Under snapshot rendering, the recorded frame renders it every frame.
            return false;
        }
        let target = texture._prePassRenderTarget;
        if (!target) {
            // (as the scene component creates it at the first render of the texture, but before it, with the cameras scheduling it)
            target = texture._prePassRenderTarget = this._newRenderTarget(texture.name + "_prePassRTT", texture);
            this._plan.changed = true;
        }
        PlanPrePassTexture(this._plan, target, camera, last, gathered, true, this._sceneTextureCamera, gathered ? 0 : this._cameraListScanId);
        return true;
    }
    // The render targets of the scene render before the render of the scene starts (see _setRenderTarget): they count in it from their
    // render, with the camera they render with (the camera left active by the previous render, unless they have their own). A texture
    // rendered by hand (texture.render() from an observer, also from an observer of a texture of the scene as it renders) with a camera
    // that nothing scheduling it in this render renders it with counts with that camera from that render until it is disposed (or the
    // camera is, or releaseManualRenders is called), however sparse its renders are: every camera scheduling it or rendering it by hand counts.
    _onTextureRender(target, plan) {
        const scene = this._scene;
        const texture = target.renderTargetTexture;
        // (a target created for this render has the layout of the camera rendering it, see _createRenderTarget)
        const mayChangeLayout = target._renderId >= 0 || target._planIndex !== -1;
        // (the render the scene asked for of this texture, not a render by hand nested in it)
        if (texture._isRenderScheduled && this._sceneRenderFrameId !== scene.getFrameId()) {
            const live = plan.live.length;
            const index = PlanPrePassTexture(plan, target, null, this._sceneRenderId + 1, false, false, null);
            // (a new entry of an existing target has no layout installed yet, whatever camera the scene would assume for it)
            const added = plan.live.length > live;
            if (added || plan.renderers[index] !== scene.activeCamera) {
                // (the layout changes if the post-processes of the camera it renders with change it, before or after)
                const moved = mayChangeLayout && (added || GetPlannedCamera(plan, index, 0, this._sceneTextureCamera) !== scene.activeCamera);
                plan.changed ||= moved && !added && ChangesPrePassLayout(plan, index, this._sceneTextureCamera);
                plan.renderers[index] = scene.activeCamera;
                plan.changed ||= moved && ChangesPrePassLayout(plan, index, this._sceneTextureCamera);
            }
        }
        else {
            const camera = texture.activeCamera ?? scene.activeCamera;
            if (!IsPlannedWith(plan, target, this._sceneRenderId, camera, this._sceneTextureCamera, !texture._isRenderScheduled)) {
                PlanPrePassTexture(plan, target, camera, Infinity, false, mayChangeLayout, this._sceneTextureCamera);
            }
        }
        // (before the texture draws, with the post-processes of the camera it renders with)
        this._updateForPlan();
    }
    _refreshGeometryBufferRendererLink() {
        if (!this.doNotUseGeometryRendererFallback) {
            this._geometryBuffer = this._scene.enableGeometryBufferRenderer();
            if (!this._geometryBuffer) {
                // Not supported
                this.doNotUseGeometryRendererFallback = true;
                return;
            }
            this._geometryBuffer._linkPrePassRenderer(this);
        }
        else {
            if (this._geometryBuffer) {
                this._geometryBuffer._unlinkPrePassRenderer();
            }
            this._geometryBuffer = null;
            this._scene.disableGeometryBufferRenderer();
        }
    }
    /**
     * Indicates if the prepass is enabled (for the target it currently renders: see _setSceneTargetSuspended)
     */
    get enabled() {
        return this._enabled && !(this._sceneTargetSuspended && this.currentRTisSceneRT);
    }
    /**
     * @internal
     * Gets the base render pass ID for a pass ID (mapping a suspended-prepass companion pass ID back to its base pass ID
     * for material override lookups while keeping the companion pass ID as the shader-variant/draw-wrapper key).
     * @param passId the effective render pass ID
     * @returns the base render pass ID, or passId itself if it is not a companion pass ID
     */
    _getBaseRenderPassId(passId) {
        return this._baseRenderPassIds.get(passId) ?? passId;
    }
    /**
     * @internal
     * Gets the suspended-prepass companion render pass ID allocated for a base render pass ID, if any.
     * @param basePassId the camera's base render pass ID
     * @returns the companion render pass ID, or undefined if none has been allocated
     */
    _getSuspendedRenderPassId(basePassId) {
        return this._suspendedRenderPassIds.get(basePassId);
    }
    /**
     * @internal
     * Gets the render pass ID a camera draws with, separating cameras bypassing the scene prepass from cameras sharing the same
     * base render pass ID (such as a shared outputRenderTarget) that render with it.
     * @param camera the camera
     * @param basePassId the camera's base render pass ID
     * @returns the effective render pass ID for both instance registration and material draw wrappers
     */
    _getCameraRenderPassId(camera, basePassId) {
        const suspended = (this._scene.activeCamera === camera && this._sceneTargetSuspended) || this._suspendedCameras.has(camera);
        if (!suspended) {
            return basePassId;
        }
        let suspendedPassId = this._suspendedRenderPassIds.get(basePassId);
        if (suspendedPassId === undefined) {
            suspendedPassId = this._engine.createRenderPassId(`${this._engine._renderPassNames[basePassId] ?? basePassId} (prepass suspended)`);
            this._suspendedRenderPassIds.set(basePassId, suspendedPassId);
            this._baseRenderPassIds.set(suspendedPassId, basePassId);
            this._releaseRenderPassObserver ??= (this._engine._onReleaseRenderPassObservable ??= new Observable()).add((releasedId) => {
                const companion = this._suspendedRenderPassIds.get(releasedId);
                if (companion !== undefined) {
                    this._suspendedRenderPassIds.delete(releasedId);
                    this._baseRenderPassIds.delete(companion);
                    this._engine.releaseRenderPassId(companion);
                }
            });
        }
        return suspendedPassId;
    }
    /**
     * @internal
     * Suspends or resumes the prepass of the scene for the camera starting to render. A camera rendering both eyes at once (multiview) can
     * only render the prepass through the path of its eyes (MultiviewPostProcessing), into texture arrays: a multiview draw into the
     * single-view textures of the prepass is invalid. Until that path renders the scene (its shaders compile, or its eyes have no
     * post-processes), the camera renders as without the prepass, in one mode: the scene binds the output of the camera, its materials
     * draw without prepass outputs, and the prepass is neither bound, nor cleared, nor composed. Every other camera resumes it.
     * @param suspended whether the prepass of the scene is suspended for the camera
     * @param camera the camera starting to render, whose materials prepare their defines in its render pass
     */
    _setSceneTargetSuspended(suspended, camera) {
        this._sceneTargetSuspended = suspended;
        if (suspended !== this._suspendedCameras.has(camera)) {
            if (suspended) {
                this._suspendedCameras.add(camera);
            }
            else {
                this._suspendedCameras.delete(camera);
            }
            // the materials of the pass prepare their prepass defines again, in the mode of the pass
            this._markAllMaterialsAsPrePassDirty();
        }
    }
    /**
     * Instantiates a prepass renderer
     * @param scene The scene
     */
    constructor(scene) {
        /**
         * To save performance, we can excluded skinned meshes from the prepass
         */
        this.excludedSkinnedMesh = [];
        /**
         * Force material to be excluded from the prepass
         * Can be useful when `useGeometryBufferFallback` is set to `true`
         * and you don't want a material to show in the effect.
         */
        this.excludedMaterials = [];
        this._lastCameraFrame = -1;
        this._lastCameraOutputId = -1;
        /**
         * Number of textures in the multi render target texture where the scene is directly rendered
         */
        this.mrtCount = 0;
        this._mrtTypes = [];
        this._mrtFormats = [];
        this._mrtLayout = [];
        this._mrtNames = [];
        this._textureIndices = [];
        // The textures the targets were last given (purposes, types and formats, in order), see _enable
        this._installedLayout = "";
        this._generateNormalsInWorldSpace = false;
        this._useSpecificClearForDepthTexture = false;
        this._isDirty = true;
        this._cameraForUpdate = null;
        this._inheritedCameraForUpdate = null;
        this._camerasForUpdate = [];
        /** The requirement of each render target at the last update, null for a render target that needs no prepass effect and no image processing. */
        this._cameraRequirements = [];
        this._cameraRequirementPool = [];
        this._cameraRequirementForCheck = new PrePassTargetRequirement();
        this._hasUnknownCameraRequirements = false;
        /**
         * Whether the requirements recorded at the last update may not be those of its cameras, so that the next check updates the prepass: a render
         * target removed since then needed something from the prepass, or one was created during the update after its requirements were recorded.
         */
        this._hasStaleRequirements = false;
        /**
         * Whether a new render target was configured for another camera than the one it inherits at the last update, the camera drawing it, so that
         * the next check compares the requirements with those of its cameras even if they are the cameras of the last update.
         */
        this._hasCameraOverride = false;
        /** The render targets being created, configured for the camera drawing them rather than the camera they inherit at the last update */
        this._createdRenderTargetCameras = new Map();
        /** Whether an update is configuring the prepass, which it does not start again for the render targets created or drawn meanwhile */
        this._isUpdating = false;
        /** The render targets created while an update configures the prepass, whose camera it uses until it has recorded the requirements */
        this._renderTargetsCreatedDuringUpdate = [];
        /** Whether the update configuring the prepass, if any, is that of a new render target, drawn by the scene's active camera */
        this._isUpdatingForCreatedRenderTarget = false;
        /**
         * Whether the observers of the image processing configuration are notified of whether image processing is applied by post-process: null if
         * not, otherwise whether the notification is that of an update
         */
        this._notifiedApplyByPostProcessFromUpdate = null;
        /** Whether image processing is applied by post-process according to the latest update, or to the pass that started the notification */
        this._applyByPostProcessToNotify = false;
        /** The number of updates that configured the prepass, to notice an update started while the effects create their post-processes */
        this._updateCount = 0;
        /** Whether image processing is applied by post-process according to the latest update, whatever the pass drawn since sets */
        this._latestUpdateApplyByPostProcess = false;
        /** Whether the effects are creating their post-processes, which the updates their render targets start do not do again */
        this._isCreatingPostProcesses = false;
        this._materialIdsForUpdate = [];
        // The targets of the scene, the default one first: one per size of camera output
        this._sceneTargets = [];
        this._sceneRenderId = 0;
        this._sceneRenderFrameId = -1;
        // The target of the scene that a camera rendered through last (null: the default one)
        this._lastSceneTarget = null;
        // The render target textures with a prepass that the scene schedules, created with the first of them
        this._plan = null;
        /**
         * Configuration for prepass effects
         */
        this._effectConfigurations = [];
        this._cameraListScanId = 0;
        this._plannedCameraListCount = 0;
        /**
         * Prevents the PrePassRenderer from using the GeometryBufferRenderer as a fallback
         */
        this.doNotUseGeometryRendererFallback = true;
        /**
         * All the render targets generated by prepass
         */
        this.renderTargets = [];
        this._clearColor = new Color4(0, 0, 0, 0);
        this._clearDepthColor = new Color4(0, 0, 0, 1); //  // sets an invalid value by default - depth in the depth texture is view.z, so 0 is not possible because view.z can't be less than camera.minZ
        this._enabled = false;
        this._geometryBufferRenderList = [];
        this._needsCompositionForThisPass = false;
        this._postProcessesSourceForThisPass = [];
        this._postProcessChainForThisPass = [];
        this._postProcessesForUpdate = [];
        this._plannedPostProcesses = [];
        /**
         * @internal
         * True while a camera renders without the prepass of the scene (see _setSceneTargetSuspended)
         */
        this._sceneTargetSuspended = false;
        // the cameras whose materials prepared their defines without the prepass of the scene (weak: an entry goes with its camera)
        this._suspendedCameras = new WeakSet();
        // companion render pass IDs used when the scene prepass is suspended for a camera, keyed by the camera's base render pass ID,
        // so cameras sharing an output with different prepass modes keep separate draw wrappers while registering and drawing instances on one pass ID
        this._suspendedRenderPassIds = new Map();
        this._baseRenderPassIds = new Map();
        this._releaseRenderPassObserver = null;
        /**
         * Set to true to disable gamma transform in PrePass.
         * Can be useful in case you already proceed to gamma transform on a material level
         * and your post processes don't need to be in linear color space.
         */
        this.disableGammaTransform = false;
        this._usedPlanForUpdate = true;
        this._scene = scene;
        this._engine = scene.getEngine();
        let type = Constants.TEXTURETYPE_UNSIGNED_BYTE;
        if (this._engine._caps.textureFloat && this._engine._caps.textureFloatLinearFiltering) {
            type = Constants.TEXTURETYPE_FLOAT;
        }
        else if (this._engine._caps.textureHalfFloat && this._engine._caps.textureHalfFloatLinearFiltering) {
            type = Constants.TEXTURETYPE_HALF_FLOAT;
        }
        for (let i = 0; i < PrePassRenderer.TextureFormats.length; ++i) {
            const format = PrePassRenderer.TextureFormats[i].format;
            if (PrePassRenderer.TextureFormats[i].type === Constants.TEXTURETYPE_FLOAT) {
                PrePassRenderer.TextureFormats[i].type = type;
                if (type === Constants.TEXTURETYPE_FLOAT &&
                    (format === Constants.TEXTUREFORMAT_R || format === Constants.TEXTUREFORMAT_RG || format === Constants.TEXTUREFORMAT_RGBA) &&
                    !this._engine._caps.supportFloatTexturesResolve) {
                    // We don't know in advance if the texture will be used as a resolve target, so we revert to half_float if the extension to resolve full float textures is not supported
                    PrePassRenderer.TextureFormats[i].type = Constants.TEXTURETYPE_HALF_FLOAT;
                }
            }
        }
        RegisterPrePassRendererSceneComponent(PrePassRenderer);
        RegisterGeometryBufferRendererSceneComponent(GeometryBufferRenderer);
        PrePassRenderer._SceneComponentInitialization(this._scene);
        this.defaultRT = this._createRenderTarget("sceneprePassRT", null);
        this._sceneTargets.push(this.defaultRT);
        this._currentTarget = this.defaultRT;
    }
    /**
     * Creates a new PrePassRenderTarget
     * This should be the only way to instantiate a `PrePassRenderTarget`
     * @param name Name of the `PrePassRenderTarget`
     * @param renderTargetTexture RenderTarget the `PrePassRenderTarget` will be attached to.
     * Can be `null` if the created `PrePassRenderTarget` is attached to the scene (default framebuffer).
     * @internal
     */
    _createRenderTarget(name, renderTargetTexture) {
        const rt = this._newRenderTarget(name, renderTargetTexture);
        // The render targets are configured for the cameras of the current configuration, except a new one that inherits the scene's camera: the
        // scene's active camera at this point draws it, and a direct render() outside the frame can have changed it since the last check. Its
        // requirement may then not match the cameras of the last check, so the next check compares the requirements again.
        const activeCamera = this._scene.activeCamera;
        const drawnByActiveCamera = !!renderTargetTexture?.useCameraPostProcesses &&
            !renderTargetTexture.activeCamera &&
            !this._getOwnerCamera(renderTargetTexture, this._camerasForUpdate) &&
            activeCamera !== this._inheritedCameraForUpdate;
        // A render target created while an update configures the prepass (by a registration hook or an effect creating its post-process) is
        // configured by that update, or by the next check if the update recorded the requirements already. It is drawn by the scene's active camera
        // if that update is the one of a new render target drawn by it, and otherwise with the cameras of the update, such as a screenshot camera
        // that is not active yet.
        if (this._isUpdating) {
            if (drawnByActiveCamera && this._isUpdatingForCreatedRenderTarget) {
                this._createdRenderTargetCameras.set(rt, activeCamera);
            }
            this._renderTargetsCreatedDuringUpdate.push(rt);
            return rt;
        }
        if (drawnByActiveCamera) {
            this._createdRenderTargetCameras.set(rt, activeCamera);
        }
        try {
            if (this._enabled) {
                this._update(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, true, this._usedPlanForUpdate);
            }
            else if (!this._isDirty) {
                // A clean disabled prepass stays as it is, without updating the materials, if the new render target needs nothing from it and the
                // other render targets and the materials need what they needed at the last update.
                this._cameraRequirements.push(null);
                if (!this._meetsRequirements(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, this._usedPlanForUpdate)) {
                    this._update(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, true, this._usedPlanForUpdate);
                }
            }
        }
        finally {
            // An observer notified of the update can have created another render target meanwhile, which an update configured with this one.
            if (this._createdRenderTargetCameras.delete(rt)) {
                this._hasCameraOverride = true;
            }
        }
        return rt;
    }
    _newRenderTarget(name, renderTargetTexture, width = this._engine.getRenderWidth(), height = this._engine.getRenderHeight()) {
        const rt = new PrePassRenderTarget(name, renderTargetTexture, { width, height }, 0, this._scene, {
            generateMipMaps: false,
            generateStencilBuffer: this._engine.isStencilEnable,
            defaultType: Constants.TEXTURETYPE_UNSIGNED_BYTE,
            types: [],
            drawOnlyOnFirstAttachmentByDefault: true,
        });
        this.renderTargets.push(rt);
        if (renderTargetTexture) {
            this._plan ??= CreatePrePassTexturePlan();
        }
        return rt;
    }
    /**
     * @internal
     * Gets the target of the scene for a camera: the one that has the size of the camera's output. Cameras whose outputs have different
     * sizes each keep their target from frame to frame, instead of resizing (reallocating) a shared one at each camera.
     * @param camera the camera about to render the scene
     * @returns the target the scene renders this camera in
     */
    _getSceneTarget(camera) {
        const defaultRT = this.defaultRT;
        const canvasWidth = this._engine.getRenderWidth(true);
        const canvasHeight = this._engine.getRenderHeight(true);
        if (this._keepsCanvasSize) {
            // The geometry buffer or depth peeling renderer shares textures of the default target: the scene keeps that single target, at
            // the size of the canvas, for every camera, as it always did
            return this._useSceneTarget(defaultRT, null, defaultRT.getRenderWidth() !== canvasWidth || defaultRT.getRenderHeight() !== canvasHeight);
        }
        const last = this._lastSceneTarget;
        if (last &&
            !camera.isRigCamera &&
            !camera._multiviewTexture &&
            !camera._renderingMultiview &&
            this._scene.getFrameId() === this._lastCameraFrame &&
            (GetCameraOutput(this._scene, camera)?.uniqueId ?? -1) === this._lastCameraOutputId) {
            // This camera overlays its image on the one the previous camera drew to the same output in this frame, whose color _beforeDraw
            // does not clear: it renders through the same target, whatever changed since (a texture first rendered between the two cameras)
            last._renderId = this._sceneRenderId;
            return last;
        }
        let output = this._scene._getSettledCameraOutputRenderTarget ? this._scene._getSettledCameraOutputRenderTarget(camera) : camera.outputRenderTarget;
        let wrapper = output ? output.renderTarget : null;
        if (wrapper &&
            (camera._multiviewTexture ||
                camera._renderingMultiview ||
                output.getViewCount() !== 1 ||
                ((wrapper.width !== canvasWidth || wrapper.height !== canvasHeight) && this._outputRequiresCanvasSize(output, camera)))) {
            // Both eyes at once (not a draw that a target of the scene, single view, receives), or post-processes keeping state sized from
            // their input on a camera drawing to this output: a target of the size of the canvas, as before
            output = null;
            wrapper = null;
        }
        const width = wrapper ? wrapper.width : canvasWidth;
        const height = wrapper ? wrapper.height : canvasHeight;
        const targets = this._sceneTargets;
        for (let i = 0; i < targets.length; i++) {
            if (targets[i].getRenderWidth() === width && targets[i].getRenderHeight() === height) {
                return this._useSceneTarget(targets[i], output, false);
            }
        }
        // No target has this size. A target whose outputs were all resized away from its size or disposed follows them: the one this output
        // rendered through first (like the eyes of an XR camera, resized together), the default one first (it takes the size of the first
        // output of the scene), then any other. A target that an output still has the size of is kept, even when no camera rendered through
        // it lately (cameras rendered in turn): _sweepSceneTargets releases it once no camera renders through it anymore.
        let free = null;
        for (let i = 0; i < targets.length; i++) {
            const left = this._outputsLeft(targets[i], canvasWidth, canvasHeight);
            if (left && (targets[i]._renderId < 0 || targets[i]._outputs.indexOf(output) !== -1)) {
                free = targets[i];
                break;
            }
            free ??= left ? targets[i] : null;
        }
        return this._useSceneTarget(free ?? this._createSceneTarget(width, height), output, true);
    }
    // True if the outputs a target of the scene rendered for (null: the canvas) all have another size now, or were disposed
    _outputsLeft(target, canvasWidth, canvasHeight) {
        const outputs = target._outputs;
        for (let i = 0; i < outputs.length; i++) {
            const wrapper = outputs[i]?.renderTarget;
            if ((wrapper || !outputs[i]) && (wrapper?.width ?? canvasWidth) === target.getRenderWidth() && (wrapper?.height ?? canvasHeight) === target.getRenderHeight()) {
                return false;
            }
        }
        return true;
    }
    // Records that a camera renders the scene through a target, for an output (null: the canvas) whose size the target has (or takes when
    // it is bound, see PrePassRenderTarget._checkSize). A claimed target is given to this output: the outputs it rendered for no longer follow it.
    _useSceneTarget(target, output, claim) {
        if (claim) {
            target._outputs.length = 0;
        }
        if (target._outputs.indexOf(output) === -1) {
            target._outputs.push(output);
        }
        target._output = output;
        target._renderId = this._sceneRenderId;
        return target;
    }
    _createSceneTarget(width, height) {
        const defaultRT = this.defaultRT;
        const rt = this._newRenderTarget(defaultRT.name, null, width, height);
        this._sceneTargets.push(rt);
        // Non-default scene targets mirror defaultRT and carry no camera requirements of their own.
        if (!this._isDirty && !this._hasStaleRequirements && this._cameraRequirements.length === this.renderTargets.length - 1) {
            this._cameraRequirements.push(null);
        }
        // The textures, samples, post-processes and state that _enable gave the default target
        rt.updateCount(this.mrtCount, { types: this._mrtTypes, formats: this._mrtFormats }, this._mrtNames.concat("prePass_DepthBuffer"));
        if (rt.samples !== defaultRT.samples) {
            rt.samples = defaultRT.samples;
        }
        rt._beforeCompositionPostProcesses.push(...defaultRT._beforeCompositionPostProcesses);
        rt.enabled = defaultRT.enabled;
        return rt;
    }
    // Once per render of the scene: forgets the disposed outputs of the targets of the scene (an XR session creates new ones), and releases
    // the targets no camera rendered through for _UnusedSceneTargetRenders renders (their output was resized or disposed, or its camera is
    // no longer rendered). The default target is kept: when idle, it replaces the target cameras rendered through last.
    _sweepSceneTargets() {
        const targets = this._sceneTargets;
        const defaultRT = this.defaultRT;
        const oldest = this._sceneRenderId - PrePassRenderer._UnusedSceneTargetRenders;
        let latest = null;
        for (let i = targets.length - 1; i >= 0; i--) {
            const target = targets[i];
            const outputs = target._outputs;
            for (let j = outputs.length - 1; j >= 0; j--) {
                if (outputs[j] && !outputs[j].renderTarget) {
                    outputs.splice(j, 1);
                }
            }
            if (target._output && !target._output.renderTarget) {
                target._output = null;
            }
            if (target !== defaultRT && target._renderId < oldest) {
                // (removes itself from the list)
                target.dispose();
            }
            else if (target !== defaultRT && (!latest || target._renderId >= latest._renderId)) {
                latest = target;
            }
        }
        if (latest && defaultRT._renderId < oldest) {
            // (released first, to hold less memory)
            defaultRT._output = latest._output;
            defaultRT._outputs.length = 0;
            defaultRT._outputs.push(...latest._outputs);
            defaultRT._renderId = latest._renderId;
            const size = { width: latest.getRenderWidth(), height: latest.getRenderHeight() };
            latest.dispose();
            defaultRT.resize(size);
            defaultRT._internalTextureDirty = true;
        }
    }
    /**
     * @param camera a camera rendering the scene
     * @returns true if the camera renders the scene in a target of the size of the canvas, whatever the size of its output: one of its
     * post-processes keeps state sized from its input that the cameras share, or keeps it per camera while a texture taking part in this
     * render renders it too (its prepass has the size of the canvas, and the post-process is activated for it with the input it was last
     * given: fed at two sizes, the state would be created again at every pass). Only the planned textures count (see prePassTexturePlan).
     */
    _cameraRequiresCanvasSize(camera) {
        const postProcesses = camera._postProcesses;
        if (KeepsSizedState(postProcesses, "shared")) {
            return true;
        }
        const plan = this._plan;
        if (!plan || !KeepsSizedState(postProcesses, "perCamera")) {
            return false;
        }
        for (let k = 0; k < plan.live.length; k++) {
            const i = plan.live[k];
            const texture = plan.targets[i].renderTargetTexture;
            for (let eye = 0; !texture.noPrePassRenderer && CountsIn(plan, i, this._sceneRenderId) && eye < GetPlannedCameraCount(plan, i); eye++) {
                // (a texture without post-processes renders none of the camera)
                const source = GetPlannedPostProcesses(plan, i, eye, this._sceneTextureCamera);
                if (source && KeepsSizedState(postProcesses, "perCamera", source)) {
                    return true;
                }
            }
        }
        return false;
    }
    /**
     * The cameras drawing to the same output overlay their images there: the scene does not clear the output between them, so each one
     * must render through the target the previous ones drew into. If one of them needs the size of the canvas, they all render at it.
     * @param output the output of the camera
     * @param camera the camera about to render the scene
     * @returns true if a camera drawing to this output has post-processes that need a target of the size of the canvas
     */
    _outputRequiresCanvasSize(output, camera) {
        if (this._cameraRequiresCanvasSize(camera)) {
            return true;
        }
        const cameras = this._scene.activeCameras;
        for (let i = 0; cameras && i < cameras.length; i++) {
            for (let j = -1; j < cameras[i]._rigCameras.length; j++) {
                const other = j < 0 ? cameras[i] : cameras[i]._rigCameras[j];
                if (other !== camera && other.outputRenderTarget === output && this._cameraRequiresCanvasSize(other)) {
                    return true;
                }
            }
        }
        return false;
    }
    /**
     * @internal
     * Called by a PrePassRenderTarget of this renderer when it is disposed
     * @param renderTarget the disposed target
     */
    _onRenderTargetDisposed(renderTarget) {
        const index = this._sceneTargets.indexOf(renderTarget);
        if (index !== -1) {
            this._sceneTargets.splice(index, 1);
        }
        if (this._currentTarget === renderTarget) {
            this._currentTarget = this.defaultRT;
        }
        if (this._lastSceneTarget === renderTarget) {
            this._lastSceneTarget = null;
        }
        if (renderTarget.renderTargetTexture && this._plan) {
            ReleasePrePassTarget(this._plan, renderTarget);
        }
    }
    /**
     * Stops counting the renders by hand of a render target texture (texture.render() called by the app, from an observer say). Such a
     * texture counts with the camera it renders with from its first render until the texture or the camera is disposed, however sparse its
     * renders are: its prepass, and that camera when its post-processes keep state sized from their input (TAA), keep the size of the
     * canvas. Call this when the app stops rendering it by hand without disposing it (it is scheduled by another camera now, say). A later
     * render by hand counts again. The cameras scheduling it (lists of render targets, materials) are not affected.
     * @param texture the render target texture
     * @param camera the camera it was rendered with by hand (default: every camera)
     */
    releaseManualRenders(texture, camera) {
        if (texture._prePassRenderTarget && this._plan) {
            ReleaseManualRenders(this._plan, texture._prePassRenderTarget, camera, this._sceneTextureCamera);
        }
    }
    /**
     * @internal
     * Called before a render target texture draws without its prepass, rendering the post-processes of the active camera: their first one
     * takes its own input back if a prepass target is its input (one of the scene, linked by the camera's last render of the scene, or the
     * texture's own), so that the texture clears and draws there, not into that prepass target. Linked again by the next pass using it.
     */
    _unlinkCameraInput() {
        const first = this._scene.activeCamera ? this._getFirstPostProcess(this._scene.activeCamera._postProcesses) : null;
        const linked = first?._prePassLink;
        // (the target linked to it, found from it; only while it has the input the prepass installed: the app may have set another since)
        if (linked && linked._outputPostProcess === first && first._forcedOutputTexture && first._forcedOutputTexture === first._prePassInput) {
            this._unlinkInternalTexture(linked);
        }
    }
    /**
     * Removes a render target. The next check of the requirements updates the prepass if the render target needed something from it at the last update.
     * @internal
     * @param prePassRenderTarget The render target
     */
    _removeRenderTarget(prePassRenderTarget) {
        const index = this.renderTargets.indexOf(prePassRenderTarget);
        if (index === -1) {
            return;
        }
        // Pooled scene targets share defaultRT's layout and carry no independent camera requirements.
        if (!prePassRenderTarget.renderTargetTexture && prePassRenderTarget !== this.defaultRT) {
            if (this._cameraRequirements.length === this.renderTargets.length) {
                this._cameraRequirements.splice(index, 1);
            }
            this.renderTargets.splice(index, 1);
            return;
        }
        // The requirement of a render target that needed nothing from the prepass, or only effects and image processing that another render target
        // needs, can go without changing the prepass: an update would configure it as it is. Otherwise the next check of the requirements updates
        // the prepass, also for the same cameras, as it may no longer need the attachments of that render target. It is not marked as dirty, which
        // would update it at the next draw, possibly after its attachments were cleared for that draw. A custom registration hook can have enabled
        // attachments that the requirements do not show.
        if (!this._hasUnknownCameraRequirements && this._cameraRequirements.length === this.renderTargets.length && this._isRequirementShared(index)) {
            const requirement = this._cameraRequirements.splice(index, 1)[0];
            this.renderTargets.splice(index, 1);
            // The other render targets needed its effects at the last update, but may need others now, if the camera of one changed since.
            if (requirement && !this._areCameraRequirementsUnchanged(this._cameraForUpdate, this._inheritedCameraForUpdate, this._camerasForUpdate, this._usedPlanForUpdate)) {
                this._hasStaleRequirements = true;
            }
            return;
        }
        this._hasStaleRequirements = true;
        this.renderTargets.splice(index, 1);
    }
    /**
     * Checks if the requirement recorded for a render target is met by the other render targets: they need each of its effects, and image
     * processing if it needs it.
     * @param index The index of the render target
     * @returns true if the render target needs nothing from the prepass that another render target does not need, and has no post-process of
     * its own if it needs something
     */
    _isRequirementShared(index) {
        const requirement = this._cameraRequirements[index];
        if (!requirement) {
            return true;
        }
        // Its own post-processes are disposed with it. An image processing post-process stops applying image processing by post-process when
        // disposed, also for the other render targets: the update at the next check applies it again.
        if (this.renderTargets[index].renderTargetTexture?.postProcesses?.length) {
            return false;
        }
        let hasImageProcessing = !requirement.hasImageProcessing;
        for (let i = 0; i < requirement.effectCount; i++) {
            const start = requirement.textureStarts[i];
            const end = requirement.textureStarts[i + 1];
            let hasEffect = false;
            for (let j = 0; j < this._cameraRequirements.length && !hasEffect; j++) {
                const other = this._cameraRequirements[j];
                hasEffect = j !== index && !!other && other.hasEffect(requirement.effectNames[i], requirement.textures, start, end);
            }
            if (!hasEffect) {
                return false;
            }
        }
        for (let j = 0; j < this._cameraRequirements.length && !hasImageProcessing; j++) {
            hasImageProcessing = j !== index && !!this._cameraRequirements[j]?.hasImageProcessing;
        }
        return hasImageProcessing;
    }
    /**
     * Indicates if rendering a prepass is supported
     */
    get isSupported() {
        return this._scene.getEngine().getCaps().drawBuffersExtension;
    }
    /**
     * Sets the proper output textures to draw in the engine.
     * @param effect The effect that is drawn. It can be or not be compatible with drawing to several output textures.
     * @param subMesh Submesh on which the effect is applied
     */
    bindAttachmentsForEffect(effect, subMesh) {
        const material = subMesh.getMaterial();
        const isPrePassCapable = material && material.isPrePassCapable;
        const excluded = material && this.excludedMaterials.indexOf(material) !== -1;
        if (this.enabled && this._currentTarget.enabled) {
            if (effect._multiTarget && isPrePassCapable && !excluded) {
                this._engine.bindAttachments(this._multiRenderAttachments);
            }
            else {
                if (this._engine._currentRenderTarget) {
                    this._engine.bindAttachments(this._defaultAttachments);
                }
                else {
                    this._engine.restoreSingleAttachment();
                }
                if (this._geometryBuffer && this.currentRTisSceneRT && !excluded) {
                    this._geometryBuffer.renderList.push(subMesh.getRenderingMesh());
                }
            }
        }
    }
    _reinitializeAttachments() {
        const multiRenderLayout = [];
        const clearLayout = [false];
        const clearDepthLayout = [false];
        const defaultLayout = [true];
        for (let i = 0; i < this.mrtCount; i++) {
            multiRenderLayout.push(true);
            if (i > 0) {
                if (this._useSpecificClearForDepthTexture && this._mrtLayout[i] === Constants.PREPASS_DEPTH_TEXTURE_TYPE) {
                    clearLayout.push(false);
                    clearDepthLayout.push(true);
                }
                else {
                    clearLayout.push(true);
                    clearDepthLayout.push(false);
                }
                defaultLayout.push(false);
            }
        }
        this._multiRenderAttachments = this._engine.buildTextureLayout(multiRenderLayout);
        this._clearAttachments = this._engine.buildTextureLayout(clearLayout);
        this._clearDepthAttachments = this._engine.buildTextureLayout(clearDepthLayout);
        this._defaultAttachments = this._engine.buildTextureLayout(defaultLayout);
    }
    _resetLayout() {
        for (let i = 0; i < PrePassRenderer.TextureFormats.length; i++) {
            this._textureIndices[PrePassRenderer.TextureFormats[i].purpose] = -1;
        }
        this._textureIndices[Constants.PREPASS_COLOR_TEXTURE_TYPE] = 0;
        this._mrtLayout = [Constants.PREPASS_COLOR_TEXTURE_TYPE];
        this._mrtTypes = [PrePassRenderer.TextureFormats[Constants.PREPASS_COLOR_TEXTURE_TYPE].type];
        this._mrtFormats = [PrePassRenderer.TextureFormats[Constants.PREPASS_COLOR_TEXTURE_TYPE].format];
        this._mrtNames = [PrePassRenderer.TextureFormats[Constants.PREPASS_COLOR_TEXTURE_TYPE].name];
        this.mrtCount = 1;
    }
    _updateGeometryBufferLayout() {
        this._refreshGeometryBufferRendererLink();
        if (this._geometryBuffer) {
            this._geometryBuffer._resetLayout();
            const texturesActivated = [];
            for (let i = 0; i < this._mrtLayout.length; i++) {
                texturesActivated.push(false);
            }
            this._geometryBuffer._linkInternalTexture(this.defaultRT.getInternalTexture());
            const matches = [
                {
                    prePassConstant: Constants.PREPASS_DEPTH_TEXTURE_TYPE,
                    geometryBufferConstant: GeometryBufferRenderer.DEPTH_TEXTURE_TYPE,
                },
                {
                    prePassConstant: Constants.PREPASS_NORMAL_TEXTURE_TYPE,
                    geometryBufferConstant: GeometryBufferRenderer.NORMAL_TEXTURE_TYPE,
                },
                {
                    prePassConstant: Constants.PREPASS_POSITION_TEXTURE_TYPE,
                    geometryBufferConstant: GeometryBufferRenderer.POSITION_TEXTURE_TYPE,
                },
                {
                    prePassConstant: Constants.PREPASS_REFLECTIVITY_TEXTURE_TYPE,
                    geometryBufferConstant: GeometryBufferRenderer.REFLECTIVITY_TEXTURE_TYPE,
                },
                {
                    prePassConstant: Constants.PREPASS_VELOCITY_TEXTURE_TYPE,
                    geometryBufferConstant: GeometryBufferRenderer.VELOCITY_TEXTURE_TYPE,
                },
            ];
            // replace textures in the geometryBuffer RT
            for (let i = 0; i < matches.length; i++) {
                const index = this._mrtLayout.indexOf(matches[i].prePassConstant);
                if (index !== -1) {
                    this._geometryBuffer._forceTextureType(matches[i].geometryBufferConstant, index);
                    texturesActivated[index] = true;
                }
            }
            this._geometryBuffer._setAttachments(this._engine.buildTextureLayout(texturesActivated));
        }
    }
    /**
     * Restores attachments for single texture draw.
     */
    restoreAttachments() {
        if (this.enabled && this._currentTarget.enabled && this._defaultAttachments) {
            if (this._engine._currentRenderTarget) {
                this._engine.bindAttachments(this._defaultAttachments);
            }
            else {
                this._engine.restoreSingleAttachment();
            }
        }
    }
    /**
     * @internal
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _beforeDraw(camera, faceIndex, layer) {
        // const previousEnabled = this._enabled && this._currentTarget.enabled;
        if (this._isDirty) {
            this._update();
        }
        if (!this.enabled || !this._currentTarget.enabled) {
            return;
        }
        if (this._geometryBuffer) {
            this._geometryBufferRenderList.length = 0;
            if (this._geometryBuffer.renderList !== this._geometryBufferRenderList) {
                this._geometryBuffer.renderList = this._geometryBufferRenderList;
            }
        }
        // A render target texture leaving the post-processes of its camera to its prepass (RenderTargetTexture._prePassPreparesFrame): they
        // are prepared once per render, before it draws (TAA prepares the jitter of its geometry), with this target already their input
        const texture = camera ? null : this._currentTarget.renderTargetTexture;
        const prepares = !!texture?._prePassPreparesFrame;
        let bound = false;
        if (prepares) {
            this._currentTarget._checkSize();
            this._setupOutputForThisPass(this._currentTarget);
            texture._prePassPreparesFrame = this._scene.postProcessManager._prepareFrame(texture.getInternalTexture());
            // The first post-process takes this target as input: preparing it bound this target, which is not bound again (each bind
            // resolves the bound target when multisampled). Only the viewport it bound with is replaced by the one this bind would set.
            bound = this._engine._currentRenderTarget === this._currentTarget.renderTarget;
            const viewport = bound ? this._engine.currentViewport : null;
            if (viewport) {
                this._engine.setViewport(viewport);
            }
        }
        if (!bound) {
            this._bindFrameBuffer();
        }
        if (camera && this._getMultiviewPostProcessing()) {
            // The prepass of both eyes of a camera rendering them at once: the scene cleared it before notifying the camera observers (see
            // Scene._renderForCamera), and what they drew into it stays. Its eyes then leave the prepass of the right eye in the textures of
            // the prepass: the next camera does not accumulate on them.
            this._lastCameraFrame = -1;
        }
        else if (camera) {
            const output = GetCameraOutput(this._scene, camera);
            const frame = this._scene.getFrameId();
            const outputId = output?.uniqueId ?? -1;
            // Consecutive overlay cameras accumulate color on one destination. Rig views
            // can select different slices of the same wrapper and must start independently.
            const shared = !camera.isRigCamera && !camera._multiviewTexture && frame === this._lastCameraFrame && outputId === this._lastCameraOutputId;
            this._clearAuxiliaryAttachments();
            if (!shared) {
                this._scene._clear(output?.clearColor);
            }
            else if (this._scene.autoClearDepthAndStencil) {
                this._engine.clear(null, false, true, true);
            }
            this._lastCameraFrame = camera.isRigCamera || camera._multiviewTexture ? -1 : frame;
            this._lastCameraOutputId = outputId;
        }
        if (!prepares) {
            this._setupOutputForThisPass(this._currentTarget, camera);
        }
    }
    /**
     * Sets an intermediary texture between prepass and postprocesses. This texture
     * will be used as input for post processes
     * @param rt The render target texture to use
     * @returns true if there are postprocesses that will use this texture,
     * false if there is no postprocesses - and the function has no effect
     */
    setCustomOutput(rt) {
        const firstPP = this._postProcessesSourceForThisPass[0];
        if (!firstPP) {
            return false;
        }
        firstPP.inputTexture = firstPP._prePassInput = rt.renderTarget;
        return true;
    }
    // eyeTarget, eyeLayer: the texture array and the layer an eye of a camera rendering both eyes at once ends in (see _afterDrawEye)
    _renderPostProcesses(prePassRenderTarget, faceIndex, layer, eyeTarget, eyeLayer) {
        const firstPP = this._postProcessesSourceForThisPass[0];
        const camera = this._scene.activeCamera;
        const rtt = prePassRenderTarget.renderTargetTexture;
        if (!rtt && !eyeTarget && this._scene._isSettledCameraOutputDisposed?.(camera)) {
            return false;
        }
        // (an eye never writes the output of its camera, a multiview framebuffer, nor the canvas)
        const cameraOutput = eyeTarget ? null : GetCameraOutput(this._scene, camera);
        // Build post process chain for this prepass post draw
        let postProcessChain = this._currentTarget._beforeCompositionPostProcesses;
        if (this._needsCompositionForThisPass) {
            postProcessChain = this._postProcessChainForThisPass;
            postProcessChain.length = 0;
            for (let index = 0; index < this._currentTarget._beforeCompositionPostProcesses.length; index++) {
                postProcessChain.push(this._currentTarget._beforeCompositionPostProcesses[index]);
            }
            postProcessChain.push(this._currentTarget.imageProcessingPostProcess);
        }
        if (rtt) {
            // (unless prepared before the texture drew, see _beforeDraw)
            if (!rtt._prePassPreparesFrame) {
                rtt._prepareFrame(this._scene, faceIndex, layer, rtt.useCameraPostProcesses);
            }
        }
        else if (firstPP) {
            this._scene.postProcessManager._prepareFrame();
        }
        else if (!postProcessChain.length) {
            if (eyeTarget) {
                // nothing writes the layer of the eye: it presents the color the scene rendered for it
                return false;
            }
            if (cameraOutput) {
                cameraOutput._bindFrameBuffer();
            }
            else {
                this._engine.restoreDefaultFramebuffer();
            }
        }
        if (postProcessChain.length) {
            const destination = rtt ?? cameraOutput;
            const outputTexture = firstPP ? firstPP.inputTexture : (eyeTarget ?? destination?.renderTarget ?? null);
            // An intermediate does not inherit the final eye or array slice.
            const output = outputTexture && destination?.renderTarget === outputTexture ? destination : null;
            this._scene.postProcessManager._prepareFrame(this._currentTarget.renderTarget?.texture, postProcessChain);
            return this._scene.postProcessManager._directRender(postProcessChain, outputTexture, output, !rtt && !firstPP && !!cameraOutput, output || outputTexture?.isCube ? faceIndex : undefined, layer, false, 0, false, postProcessChain.length, !firstPP && eyeTarget ? eyeLayer : undefined);
        }
        return true;
    }
    /**
     * Gets the post-processing of the eyes of the scene's camera when it renders the prepass of both eyes at once (multiview), into texture
     * arrays from which each eye gets its prepass before its post-processes run (see MultiviewPostProcessing)
     * @returns the post-processing of the eyes, or null
     */
    _getMultiviewPostProcessing() {
        const postProcessing = this.currentRTisSceneRT ? this._scene.activeCamera?._multiviewPostProcessing : null;
        return postProcessing?.isRenderingScene && postProcessing.renderingPrePass ? postProcessing : null;
    }
    /**
     * @internal
     * @returns false if a post-process of the prepass was not ready (its output was not written)
     */
    _afterDraw(faceIndex, layer) {
        if (this._getMultiviewPostProcessing()) {
            // the eyes run the post-processes of the prepass in turn, once both are drawn
            return true;
        }
        if (this.enabled && this._currentTarget.enabled) {
            return this._renderPostProcesses(this._currentTarget, faceIndex, layer);
        }
        return true;
    }
    /**
     * @internal
     * Runs the post-processes of the prepass for an eye of a camera rendering both eyes at once (see MultiviewPostProcessing), once the
     * prepass of the eye is in the textures of the prepass. They write where the eye continues from: the input of the first post-process of
     * the eye, or the layer of the eye when it has none. The eyes can have different post-processes (one attached to an eye), and the
     * camera none: the prepass is set up for the chain of the eye, not for the camera's as when the scene was drawn.
     * @param eye the eye, the active camera of the scene
     * @param head the camera rendering both eyes, whose place among the active cameras selects the composition
     * @param eyeTarget the texture array the eyes end in
     * @param layer the layer of the eye in it
     * @param prePassRenderTarget the scene prepass target selected for the head camera (defaults to the current target)
     * @returns true if the input of the first post-process of the eye, or the layer of the eye when it has none, holds the view of the eye
     * (false if a post-process of the prepass was not ready, or if the eye has no post-process and the prepass none)
     */
    _afterDrawEye(eye, head, eyeTarget, layer, prePassRenderTarget = this._currentTarget) {
        if (!this._enabled || (this._sceneTargetSuspended && !prePassRenderTarget.renderTargetTexture) || !prePassRenderTarget.enabled) {
            return false;
        }
        this._currentTarget = prePassRenderTarget;
        this._setupOutputForThisPass(this._currentTarget, eye, head);
        return this._renderPostProcesses(this._currentTarget, undefined, undefined, eyeTarget, layer);
    }
    /**
     * Clears the current prepass render target (in the sense of settings pixels to the scene clear color value)
     * @internal
     */
    _clear() {
        if (this._isDirty) {
            this._update();
        }
        // the prepass of the eyes of a camera rendering both eyes at once is cleared when it renders (see MultiviewPostProcessing)
        const camera = this.currentRTisSceneRT ? this._scene.activeCamera : null;
        if (camera?._renderingMultiview && camera._multiviewPostProcessing && !camera._multiviewPostProcessing.isRenderingScene) {
            return;
        }
        if (this.enabled && this._currentTarget.enabled) {
            this._bindFrameBuffer();
            this._clearAuxiliaryAttachments();
        }
    }
    _clearAuxiliaryAttachments() {
        this._engine.bindAttachments(this._clearAttachments);
        this._engine.clear(this._clearColor, true, false, false);
        if (this._useSpecificClearForDepthTexture) {
            this._engine.bindAttachments(this._clearDepthAttachments);
            this._engine.clear(this._clearDepthColor, true, false, false);
        }
        this._engine.bindAttachments(this._defaultAttachments);
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _bindFrameBuffer() {
        const multiviewPostProcessing = this._getMultiviewPostProcessing();
        if (multiviewPostProcessing) {
            // the prepass of both eyes
            multiviewPostProcessing.bindSceneTarget();
            return;
        }
        if (this._enabled && this._currentTarget.enabled) {
            this._currentTarget._checkSize();
            const internalTexture = this._currentTarget.renderTarget;
            if (internalTexture) {
                this._engine.bindFramebuffer(internalTexture);
            }
        }
    }
    _setEnabled(enabled) {
        this._enabled = enabled;
    }
    _setRenderTargetEnabled(prePassRenderTarget, enabled) {
        prePassRenderTarget.enabled = enabled;
        if (!enabled) {
            this._unlinkInternalTexture(prePassRenderTarget);
        }
    }
    /**
     * Adds an effect configuration to the prepass render target.
     * If an effect has already been added, it won't add it twice and will return the configuration
     * already present.
     * @param cfg the effect configuration
     * @returns the effect configuration now used by the prepass
     */
    addEffectConfiguration(cfg) {
        // Do not add twice
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            if (this._effectConfigurations[i].name === cfg.name) {
                return this._effectConfigurations[i];
            }
        }
        this._effectConfigurations.push(cfg);
        if (cfg.clearColor) {
            this._clearColor.copyFrom(cfg.clearColor);
        }
        return cfg;
    }
    /**
     * Retrieves an effect configuration by name
     * @param name the name of the effect configuration
     * @returns the effect configuration, or null if not present
     */
    getEffectConfiguration(name) {
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            if (this._effectConfigurations[i].name === name) {
                return this._effectConfigurations[i];
            }
        }
        return null;
    }
    _enable() {
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            if (this._effectConfigurations[i].enabled) {
                this._enableTextures(this._effectConfigurations[i].texturesRequired);
            }
        }
        // The targets keep the textures they were given, and what was drawn into them in this frame, when the purposes, types and formats
        // are unchanged, in order (TextureFormats can be changed, and the prepass disabled in between). Only built when the prepass updates.
        const layout = `${this._mrtLayout}|${this._mrtTypes}|${this._mrtFormats}`;
        const layoutChanged = layout !== this._installedLayout;
        if (layoutChanged) {
            this._installedLayout = layout;
            // The targets no longer hold what the previous camera of the frame drew: the next one does not overlay it (see _beforeDraw)
            this._lastCameraFrame = -1;
        }
        for (let i = 0; i < this.renderTargets.length; i++) {
            if (layoutChanged || this.renderTargets[i].count !== this.mrtCount) {
                this.renderTargets[i].updateCount(this.mrtCount, { types: this._mrtTypes, formats: this._mrtFormats }, this._mrtNames.concat("prePass_DepthBuffer"));
            }
        }
        // The post-processes that the effects have not created yet are added once the update has configured the prepass and created them.
        this._buildPostProcessChains();
        this._reinitializeAttachments();
        this._setEnabled(true);
        this._updateGeometryBufferLayout();
    }
    /**
     * Sets on each render target the post-processes of the enabled effects, which run before the composition.
     */
    _buildPostProcessChains() {
        for (let i = 0; i < this.renderTargets.length; i++) {
            this.renderTargets[i]._resetPostProcessChain();
            for (let j = 0; j < this._effectConfigurations.length; j++) {
                // TODO : subsurface scattering has 1 scene-wide effect configuration
                // solution : do not stock postProcess on effectConfiguration, but in the prepassRenderTarget (hashmap configuration => postProcess)
                // And call createPostProcess whenever the post process does not exist in the RT
                if (this._effectConfigurations[j].enabled && this._effectConfigurations[j].postProcess) {
                    this.renderTargets[i]._beforeCompositionPostProcesses.push(this._effectConfigurations[j].postProcess);
                }
            }
        }
    }
    /**
     * Creates the post-processes of the enabled effects that have none yet, once an update has configured the prepass. An effect can create and
     * draw a render target as it creates its post-process: that render target then starts its own update, which configures the prepass for it
     * before it draws.
     */
    _createEffectPostProcesses() {
        if (this._isCreatingPostProcesses) {
            return;
        }
        let created = false;
        // A render target an effect draws changes the render target the prepass draws to, such as the one whose clear started the update.
        const currentTarget = this._currentTarget;
        this._isCreatingPostProcesses = true;
        try {
            // An update started meanwhile can register more effects, which are created in turn.
            for (let i = 0; i < this._effectConfigurations.length; i++) {
                const configuration = this._effectConfigurations[i];
                if (configuration.enabled && !configuration.postProcess && configuration.createPostProcess) {
                    configuration.createPostProcess();
                    created = true;
                }
            }
        }
        finally {
            this._isCreatingPostProcesses = false;
            this._currentTarget = currentTarget;
            if (created) {
                this._buildPostProcessChains();
            }
        }
    }
    _disable() {
        this._setEnabled(false);
        this._scene._setPreviousWorldMatricesRequired(this, false);
        for (let i = 0; i < this.renderTargets.length; i++) {
            this._setRenderTargetEnabled(this.renderTargets[i], false);
        }
        this._resetLayout();
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            this._effectConfigurations[i].enabled = false;
        }
    }
    _getPostProcessesSource(prePassRenderTarget, camera) {
        if (camera) {
            return camera._postProcesses;
        }
        else if (prePassRenderTarget.renderTargetTexture) {
            if (prePassRenderTarget.renderTargetTexture.useCameraPostProcesses) {
                const camera = prePassRenderTarget.renderTargetTexture.activeCamera ? prePassRenderTarget.renderTargetTexture.activeCamera : this._scene.activeCamera;
                return camera ? camera._postProcesses : [];
            }
            else if (prePassRenderTarget.renderTargetTexture.postProcesses) {
                return prePassRenderTarget.renderTargetTexture.postProcesses;
            }
            else {
                return [];
            }
        }
        else {
            return this._scene.activeCamera ? this._scene.activeCamera._postProcesses : [];
        }
    }
    // activeCamera: the camera of the scene that drew the pass, when the post-processes that follow are those of one of its eyes (camera).
    // The scene is then already drawn: what the draw of the scene reads (its clear, the image processing of its materials) is left as it is.
    _setupOutputForThisPass(prePassRenderTarget, camera, activeCamera = camera) {
        // Order is : draw ===> prePassRenderTarget._postProcesses ==> ipp ==> camera._postProcesses
        const secondaryCamera = activeCamera && this._scene.activeCameras && !!this._scene.activeCameras.length && this._scene.activeCameras.indexOf(activeCamera) !== 0;
        const beforeSceneDraw = activeCamera === camera;
        const postProcessesSource = this._getPostProcessesSource(prePassRenderTarget, camera);
        this._postProcessesSourceForThisPass.length = 0;
        for (let index = 0; index < postProcessesSource.length; index++) {
            const postProcess = postProcessesSource[index];
            if (postProcess) {
                this._postProcessesSourceForThisPass.push(postProcess);
            }
        }
        if (beforeSceneDraw) {
            this._scene.autoClear = true;
        }
        const cameraHasImageProcessing = this._hasImageProcessing(this._postProcessesSourceForThisPass);
        this._needsCompositionForThisPass = !cameraHasImageProcessing && !this.disableGammaTransform && this._needsImageProcessing() && !secondaryCamera;
        const firstCameraPP = this._getFirstPostProcess(this._postProcessesSourceForThisPass);
        const firstPrePassPP = prePassRenderTarget._beforeCompositionPostProcesses && prePassRenderTarget._beforeCompositionPostProcesses[0];
        let firstPP = null;
        // Setting the scene-wide post process configuration
        if (beforeSceneDraw) {
            this._setApplyByPostProcess(this._needsCompositionForThisPass || cameraHasImageProcessing, false);
        }
        // Create composition effect if needed
        if (this._needsCompositionForThisPass && !prePassRenderTarget.imageProcessingPostProcess) {
            prePassRenderTarget._createCompositionEffect();
        }
        // Setting the prePassRenderTarget as input texture of the first PP
        if (firstPrePassPP) {
            firstPP = firstPrePassPP;
        }
        else if (this._needsCompositionForThisPass) {
            firstPP = prePassRenderTarget.imageProcessingPostProcess;
        }
        else if (firstCameraPP) {
            firstPP = firstCameraPP;
        }
        this._linkInternalTexture(prePassRenderTarget, firstPP);
    }
    _linkInternalTexture(prePassRenderTarget, postProcess) {
        if (postProcess) {
            postProcess.autoClear = false;
            postProcess.inputTexture = postProcess._prePassInput = prePassRenderTarget.renderTarget;
            // (one target is linked to a post-process at a time, the one whose input it has: the one before lets it go)
            const previous = postProcess._prePassLink;
            if (previous && previous !== prePassRenderTarget && previous._outputPostProcess === postProcess) {
                previous._outputPostProcess = null;
            }
            postProcess._prePassLink = prePassRenderTarget;
        }
        if (prePassRenderTarget._outputPostProcess !== postProcess) {
            if (prePassRenderTarget._outputPostProcess) {
                this._unlinkInternalTexture(prePassRenderTarget);
            }
            prePassRenderTarget._outputPostProcess = postProcess;
        }
        if (prePassRenderTarget._internalTextureDirty) {
            // (the geometry buffer renderer is linked with the default target: the other targets of the scene do not refresh the link)
            if (prePassRenderTarget === this.defaultRT || prePassRenderTarget.renderTargetTexture) {
                this._updateGeometryBufferLayout();
            }
            prePassRenderTarget._internalTextureDirty = false;
        }
    }
    /**
     * @internal
     */
    _unlinkInternalTexture(prePassRenderTarget) {
        if (prePassRenderTarget._outputPostProcess) {
            prePassRenderTarget._outputPostProcess.autoClear = true;
            prePassRenderTarget._outputPostProcess.restoreDefaultInputTexture();
            prePassRenderTarget._outputPostProcess._prePassLink = null;
            prePassRenderTarget._outputPostProcess = null;
        }
    }
    _needsImageProcessing() {
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            if (this._effectConfigurations[i].enabled && this._effectConfigurations[i].needsImageProcessing) {
                return true;
            }
        }
        return false;
    }
    _hasImageProcessing(postProcesses) {
        let isIPPAlreadyPresent = false;
        if (postProcesses) {
            for (let i = 0; i < postProcesses.length; i++) {
                if (postProcesses[i]?.getClassName() === "ImageProcessingPostProcess") {
                    isIPPAlreadyPresent = true;
                    break;
                }
            }
        }
        return isIPPAlreadyPresent;
    }
    /**
     * Internal, gets the first post proces.
     * @param postProcesses
     * @returns the first post process to be run on this camera.
     */
    _getFirstPostProcess(postProcesses) {
        for (let ppIndex = 0; ppIndex < postProcesses.length; ppIndex++) {
            if (postProcesses[ppIndex] !== null) {
                return postProcesses[ppIndex];
            }
        }
        return null;
    }
    /**
     * Marks the prepass renderer as dirty, triggering a check if the prepass is necessary for the next rendering.
     */
    markAsDirty() {
        this._isDirty = true;
    }
    /**
     * Whether the next check updates the prepass even for the cameras of the last one: it was marked as dirty, or a render target that needed
     * something from it was removed, or one was created, since the requirements were recorded. Its layout may then not be what those cameras need,
     * and the scene does not choose the framebuffer of a camera from it.
     * @internal
     */
    get _needsUpdate() {
        return this._isDirty || this._hasStaleRequirements;
    }
    /**
     * Enables a texture on the MultiRenderTarget for prepass
     * @param types
     */
    _enableTextures(types) {
        for (let i = 0; i < types.length; i++) {
            const type = types[i];
            // Materials only write these for the geometry renderer of frame graphs: their entries in TextureFormats only
            // keep each type at its index.
            if (type === Constants.PREPASS_ALBEDO_TEXTURE_TYPE || type === Constants.PREPASS_NORMALIZED_VIEW_DEPTH_TEXTURE_TYPE) {
                continue;
            }
            if (this._textureIndices[type] === -1) {
                this._textureIndices[type] = this._mrtLayout.length;
                this._mrtLayout.push(type);
                this._mrtTypes.push(PrePassRenderer.TextureFormats[type].type);
                this._mrtFormats.push(PrePassRenderer.TextureFormats[type].format);
                this._mrtNames.push(PrePassRenderer.TextureFormats[type].name);
                this.mrtCount++;
            }
            if (type === Constants.PREPASS_VELOCITY_TEXTURE_TYPE || type === Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE) {
                this._scene._setPreviousWorldMatricesRequired(this, true);
            }
        }
    }
    /**
     * Makes sure that the prepass renderer is up to date if it has been dirtified.
     */
    update() {
        // The first camera determines the scene prepass, while the scene's render targets without a camera are drawn with the active camera.
        const camera = this._getCameraForUpdate();
        this._updateForCameras(camera, this._scene.activeCamera || camera, this._scene.activeCameras, true);
    }
    /**
     * Updates the prepass if it is dirty, as the scene clears for the cameras of a frame. The check after the render targets has already
     * prepared the prepass for those cameras, with the camera the render targets without a camera were drawn with: checking the cameras again
     * here would configure those render targets for the camera drawing first instead, and the next frame back.
     * @internal
     */
    _updateIfDirty() {
        if (this._isDirty) {
            const camera = this._getCameraForUpdate();
            const inheritedCamera = this._inheritedCameraForUpdate && !this._inheritedCameraForUpdate.isDisposed() ? this._inheritedCameraForUpdate : this._scene.activeCamera || camera;
            this._update(camera, inheritedCamera, this._scene.activeCameras);
        }
    }
    /**
     * Reports whether the prepass is dirty, has stale requirements, or had a mid-frame camera override.
     * @internal
     */
    get _hasPendingFrameUpdate() {
        return this._isDirty || this._hasStaleRequirements || this._hasCameraOverride;
    }
    /**
     * Reports whether the last prepass update was already prepared for the given primary camera and active camera list.
     * @param camera The primary camera for the scene prepass
     * @param cameras The active camera list
     * @returns true if both match the last update
     * @internal
     */
    _isPreparedFor(camera, cameras) {
        return this._cameraForUpdate === camera && this._areCamerasForUpdate(cameras);
    }
    /**
     * Gets the inherited RTT camera recorded by the frame's prepass update when still live, else the given fallback.
     * @param fallback The fallback camera when no live inherited camera is recorded
     * @returns the inherited camera to preserve during a mid-frame refresh
     * @internal
     */
    _getInheritedCameraForRefresh(fallback) {
        return this._inheritedCameraForUpdate && !this._inheritedCameraForUpdate.isDisposed() ? this._inheritedCameraForUpdate : fallback;
    }
    /**
     * Checks prepass requirements for a render where a single camera is active, such as a screenshot.
     * @internal
     * @param camera The camera used for the scene prepass and by render targets without a camera of their own
     */
    _updateForCamera(camera) {
        // No other camera renders, so the render targets in the custom render targets of the active cameras are not drawn with them.
        this._updateForCameras(camera, camera, null, false);
    }
    /**
     * Checks the prepass requirements again for the cameras of a frame, once the scene's render targets are drawn: a render target can change them
     * (for example by detaching a post-process), or update the prepass for its own camera.
     * @internal
     * @param camera The camera that draws first, which determines the scene prepass
     * @param inheritedCamera The camera used by the scene's render targets without a camera of their own
     * @param cameraRenderTargetsOnly When true, preserve the already-planned scene.customRenderTargets and only rescan camera-local customRenderTargets
     */
    _updateForFrame(camera, inheritedCamera, cameraRenderTargetsOnly = false) {
        if (this._sceneRenderFrameId !== this._scene.getFrameId()) {
            this._sceneRenderId++;
            this._sceneRenderFrameId = this._scene.getFrameId();
            this._sweepSceneTargets();
        }
        this._planRenderTargets(false, cameraRenderTargetsOnly);
        this._updateForCameras(camera, inheritedCamera, this._scene.activeCameras, true);
    }
    _updateForCameras(camera, inheritedCamera, cameras, usePlanned) {
        if (this._isUpdating) {
            return;
        }
        const planChanged = usePlanned && !!this._plan?.changed;
        if (!this._isDirty && !this._hasStaleRequirements) {
            if (planChanged) {
                if (!this._enabled) {
                    while (this._cameraRequirements.length < this.renderTargets.length) {
                        this._cameraRequirements.push(null);
                    }
                    if (this._meetsRequirements(camera, inheritedCamera, cameras, usePlanned)) {
                        this._hasCameraOverride = false;
                        this._cameraForUpdate = camera;
                        this._inheritedCameraForUpdate = inheritedCamera;
                        this._usedPlanForUpdate = usePlanned;
                        if (!this._areCamerasForUpdate(cameras)) {
                            this._setCamerasForUpdate(cameras);
                        }
                        this._plan.changed = false;
                        return;
                    }
                }
            }
            else {
                const sameCameras = this._areCamerasForUpdate(cameras);
                // A render target configured for the camera drawing it may need something else with these cameras, even if they did not change.
                if (!this._hasCameraOverride &&
                    sameCameras &&
                    this._cameraForUpdate === camera &&
                    this._inheritedCameraForUpdate === inheritedCamera &&
                    this._usedPlanForUpdate === usePlanned) {
                    return;
                }
                // Cameras whose post-processes need the same prepass effects keep the current attachments and material state.
                if (this._meetsRequirements(camera, inheritedCamera, cameras, usePlanned)) {
                    this._hasCameraOverride = false;
                    this._cameraForUpdate = camera;
                    this._inheritedCameraForUpdate = inheritedCamera;
                    this._usedPlanForUpdate = usePlanned;
                    if (!sameCameras) {
                        this._setCamerasForUpdate(cameras);
                    }
                    return;
                }
            }
        }
        this._update(camera, inheritedCamera, cameras, false, usePlanned);
    }
    /**
     * Checks if the current attachments and material state meet the requirements of the render targets for some cameras, which is the case
     * when the materials are those of the last update and the post-processes of each render target need the effects they needed then.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     * @returns true if the requirements are met, in which case the effect configurations of the post-processes are registered
     */
    _meetsRequirements(camera, inheritedCamera, cameras, usePlanned) {
        if (this._hasUnknownCameraRequirements || !this._areMaterialsUnchanged() || this._registerPostProcesses(camera, inheritedCamera, cameras, usePlanned)) {
            return false;
        }
        return this._areCameraRequirementsUnchanged(camera, inheritedCamera, cameras, usePlanned);
    }
    /**
     * Checks if a list of active cameras is the one of the last update.
     * @param cameras The active cameras, which draw the render targets in their custom render targets
     * @returns true if the cameras are the same, in the same order
     */
    _areCamerasForUpdate(cameras) {
        const current = this._camerasForUpdate;
        const count = cameras ? cameras.length : 0;
        if (current.length !== count) {
            return false;
        }
        for (let i = 0; i < count; i++) {
            if (current[i] !== cameras[i]) {
                return false;
            }
        }
        return true;
    }
    _setCamerasForUpdate(cameras) {
        const current = this._camerasForUpdate;
        if (cameras === current) {
            return;
        }
        current.length = 0;
        if (cameras) {
            for (let i = 0; i < cameras.length; i++) {
                current.push(cameras[i]);
            }
        }
    }
    _getCameraForUpdate() {
        // In a multi-camera render the first camera determines the scene prepass.
        return this._scene.activeCameras?.[0] ?? this._scene.activeCamera;
    }
    _getPostProcessesForUpdate(prePassRenderTarget, camera, inheritedCamera, cameras, usePlanned) {
        const renderTargetTexture = prePassRenderTarget.renderTargetTexture;
        if (!renderTargetTexture) {
            return prePassRenderTarget === this.defaultRT && camera ? camera._postProcesses : null;
        }
        if (renderTargetTexture.useCameraPostProcesses) {
            if (usePlanned &&
                !this._createdRenderTargetCameras.has(prePassRenderTarget) &&
                this._plan &&
                FollowsPlannedCameras(prePassRenderTarget) &&
                CollectPlannedPostProcesses(this._plan, prePassRenderTarget, this._sceneRenderId, inheritedCamera ?? this._sceneTextureCamera, this._plannedPostProcesses)) {
                return this._plannedPostProcesses;
            }
            const renderTargetCamera = renderTargetTexture.activeCamera ??
                this._getOwnerCamera(renderTargetTexture, cameras) ??
                (this._createdRenderTargetCameras.has(prePassRenderTarget) ? this._createdRenderTargetCameras.get(prePassRenderTarget) : inheritedCamera);
            return renderTargetCamera ? renderTargetCamera._postProcesses : null;
        }
        return renderTargetTexture.postProcesses ?? null;
    }
    /**
     * Gets the active camera that lists a render target in its custom render targets, and draws it.
     * @param renderTargetTexture The render target
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @returns the camera, or null if the render target is not a camera render target
     */
    _getOwnerCamera(renderTargetTexture, cameras) {
        if (cameras) {
            for (let i = 0; i < cameras.length; i++) {
                if (cameras[i].customRenderTargets.indexOf(renderTargetTexture) !== -1) {
                    return cameras[i];
                }
            }
        }
        return null;
    }
    /**
     * Checks if a post-process registers with the prepass renderer through a custom hook, whose requirements are unknown.
     * @param postProcess The post-process
     * @returns true if the post-process overrides setPrePassRenderer
     */
    _hasCustomRegistration(postProcess) {
        return postProcess.setPrePassRenderer !== PostProcess.prototype.setPrePassRenderer;
    }
    /**
     * Sets, for each render target, the prepass effects (with their textures) that its post-processes need and whether they include image processing.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     */
    _collectCameraRequirements(camera, inheritedCamera, cameras, usePlanned) {
        const requirements = this._cameraRequirements;
        const pool = this._cameraRequirementPool;
        requirements.length = 0;
        let used = 0;
        for (let i = 0; i < this.renderTargets.length; i++) {
            if (used === pool.length) {
                pool.push(new PrePassTargetRequirement());
            }
            const requirement = pool[used];
            if (requirement.set(this._getPostProcessesForUpdate(this.renderTargets[i], camera, inheritedCamera, cameras, usePlanned))) {
                requirements.push(requirement);
                used++;
            }
            else {
                requirements.push(null);
            }
        }
        this._plannedPostProcesses.length = 0;
    }
    /**
     * Registers the post-processes of each render target with the prepass renderer, as a full update does.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     * @returns true if a post-process registers through a custom hook, so that its requirements are unknown; the hooks are not run then
     */
    _registerPostProcesses(camera, inheritedCamera, cameras, usePlanned) {
        const postProcessesToRegister = this._postProcessesForUpdate;
        postProcessesToRegister.length = 0;
        for (let i = 0; i < this.renderTargets.length; i++) {
            const postProcesses = this._getPostProcessesForUpdate(this.renderTargets[i], camera, inheritedCamera, cameras, usePlanned);
            if (!postProcesses) {
                continue;
            }
            for (let j = 0; j < postProcesses.length; j++) {
                const postProcess = postProcesses[j];
                if (!postProcess) {
                    continue;
                }
                // Only the default registration, which registers the effect configuration of the post-process, can be compared.
                if (this._hasCustomRegistration(postProcess)) {
                    this._plannedPostProcesses.length = 0;
                    return true;
                }
                postProcessesToRegister.push(postProcess);
            }
        }
        this._plannedPostProcesses.length = 0;
        for (let i = 0; i < postProcessesToRegister.length; i++) {
            postProcessesToRegister[i].setPrePassRenderer(this);
        }
        return false;
    }
    _areMaterialsUnchanged() {
        const materials = this._scene.materials;
        if (materials.length !== this._materialIdsForUpdate.length) {
            return false;
        }
        for (let i = 0; i < materials.length; i++) {
            if (materials[i].uniqueId !== this._materialIdsForUpdate[i]) {
                return false;
            }
        }
        return true;
    }
    /**
     * Checks if the post-processes of each render target need what they needed at the last update.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     * @returns true if the requirements are unchanged
     */
    _areCameraRequirementsUnchanged(camera, inheritedCamera, cameras, usePlanned) {
        const current = this._cameraRequirements;
        if (current.length !== this.renderTargets.length) {
            return false;
        }
        const requirement = this._cameraRequirementForCheck;
        for (let i = 0; i < current.length; i++) {
            const needed = requirement.set(this._getPostProcessesForUpdate(this.renderTargets[i], camera, inheritedCamera, cameras, usePlanned));
            const previous = current[i];
            if (previous ? !needed || !previous.equals(requirement) : needed) {
                this._plannedPostProcesses.length = 0;
                return false;
            }
        }
        this._plannedPostProcesses.length = 0;
        return true;
    }
    /**
     * Updates the prepass for some cameras, and notifies the observers of the image processing configuration.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param forCreatedRenderTarget Whether the update is that of a new render target, drawn by the scene's active camera
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     */
    _update(camera = this._getCameraForUpdate(), inheritedCamera = this._scene.activeCamera, cameras = this._scene.activeCameras, forCreatedRenderTarget = false, usePlanned = true) {
        // A render target that a registration hook or an effect creates and draws during the update, which can clear a dirty prepass, does not
        // start the update again: the update in progress, or the next check, configures it.
        if (this._isUpdating) {
            return;
        }
        let applyByPostProcess;
        this._isUpdating = true;
        this._isUpdatingForCreatedRenderTarget = forCreatedRenderTarget;
        try {
            applyByPostProcess = this._updateRenderTargets(camera, inheritedCamera, cameras, usePlanned);
            this._latestUpdateApplyByPostProcess = applyByPostProcess;
        }
        finally {
            this._isUpdating = false;
            this._isUpdatingForCreatedRenderTarget = false;
            // The render targets created meanwhile were configured for the camera drawing them, until the requirements were recorded.
            for (let i = 0; i < this._renderTargetsCreatedDuringUpdate.length; i++) {
                if (this._createdRenderTargetCameras.delete(this._renderTargetsCreatedDuringUpdate[i])) {
                    this._hasCameraOverride = true;
                }
            }
            this._renderTargetsCreatedDuringUpdate.length = 0;
        }
        // The effects create their post-processes once the prepass is configured, so that a render target they create and draw is configured
        // before it draws. The update it starts then notifies the observers of its own setting, which is the latest, and the draw that follows
        // sets the setting of its own pass: the setting of the latest update applies again, with a notification if the draw changed it.
        const updateCount = this._updateCount;
        this._createEffectPostProcesses();
        if (this._updateCount !== updateCount) {
            applyByPostProcess = this._latestUpdateApplyByPostProcess;
            if (this._scene.imageProcessingConfiguration.applyByPostProcess === applyByPostProcess) {
                return;
            }
        }
        // The observers of the image processing configuration are notified once the prepass is configured, so that a render target they create and
        // draw is configured before it draws.
        this._setApplyByPostProcess(applyByPostProcess, true);
    }
    /**
     * Sets whether image processing is applied by post-process, for an update or for the pass being set up, and notifies the observers of the
     * image processing configuration. They are not notified again while they are notified: a value that an update or a draw they start sets
     * meanwhile applies at once, and once they return they are notified of the value that started the notification, or of the latest update if
     * an update started it, if it is not the one they last heard of, a few times at most, after which that value is set without notifying them:
     * the defines that image processing builds from it, for its post-processes and the materials, are then updated directly. The render target
     * the prepass draws to, which a draw they start changes, is restored after the notification.
     * @param value Whether image processing is applied by post-process
     * @param fromUpdate Whether the value is that of an update, which notifies the observers also when image processing stays applied by
     * post-process, as it always did
     */
    _setApplyByPostProcess(value, fromUpdate) {
        const configuration = this._scene.imageProcessingConfiguration;
        if (this._notifiedApplyByPostProcessFromUpdate !== null) {
            configuration._applyByPostProcess = value;
            if (fromUpdate && this._notifiedApplyByPostProcessFromUpdate) {
                this._applyByPostProcessToNotify = value;
            }
            return;
        }
        const currentTarget = this._currentTarget;
        this._applyByPostProcessToNotify = value;
        this._notifiedApplyByPostProcessFromUpdate = fromUpdate;
        try {
            let notified = configuration.applyByPostProcess;
            if (fromUpdate && value && notified) {
                configuration.applyByPostProcess = false;
                notified = false;
            }
            // Observers that keep changing the value through the updates they start stop after a few notifications. The value of the latest
            // update, which its requirements reflect, is set even if they are not notified of it again.
            for (let i = 0; i < 4 && notified !== this._applyByPostProcessToNotify; i++) {
                notified = this._applyByPostProcessToNotify;
                // The setter notifies of a change only, from a value that a draw during the last notification may have set already.
                configuration._applyByPostProcess = !notified;
                configuration.applyByPostProcess = notified;
            }
            configuration._applyByPostProcess = this._applyByPostProcessToNotify;
            // The observers were last notified of another value if they reached the limit. What image processing computes from the value as it
            // is notified is updated directly instead, without the observers that would start updates again.
            if (notified !== this._applyByPostProcessToNotify) {
                this._updateImageProcessingDefines(configuration);
            }
        }
        finally {
            this._notifiedApplyByPostProcessFromUpdate = null;
            this._currentTarget = currentTarget;
        }
    }
    /**
     * Updates the defines that depend on whether image processing is applied by post-process, for a value set without notifying the observers
     * of the image processing configuration: those of its image processing post-processes, which they build when notified, and those of the
     * materials, which they build again once marked as dirty.
     * @param configuration The image processing configuration
     */
    _updateImageProcessingDefines(configuration) {
        this._updateImageProcessingPostProcesses(this._scene.postProcesses, configuration);
        // Image processing post-processes without a camera, such as the composition of the prepass render targets, are listed by the engine.
        this._updateImageProcessingPostProcesses(this._engine.postProcesses, configuration);
        const materials = this._scene.materials;
        for (let i = 0; i < materials.length; i++) {
            materials[i].markAsDirty(Material.ImageProcessingDirtyFlag);
        }
    }
    _updateImageProcessingPostProcesses(postProcesses, configuration) {
        for (let i = 0; i < postProcesses.length; i++) {
            const postProcess = postProcesses[i];
            if (postProcess.getClassName() === "ImageProcessingPostProcess" && postProcess.imageProcessingConfiguration === configuration) {
                postProcess._updateParameters();
            }
        }
    }
    /**
     * Configures the prepass and its render targets for some cameras.
     * @param camera The camera used for the scene prepass
     * @param inheritedCamera The camera used by render targets that inherit the active camera
     * @param cameras The active cameras that draw the render targets in their custom render targets
     * @param usePlanned Whether planned multi-camera schedules apply to camera-inheriting render targets
     * @returns true if image processing is applied by post-process
     */
    _updateRenderTargets(camera, inheritedCamera, cameras, usePlanned) {
        this._updateCount++;
        this._cameraForUpdate = camera;
        this._inheritedCameraForUpdate = inheritedCamera;
        this._usedPlanForUpdate = usePlanned;
        this._setCamerasForUpdate(cameras);
        this._hasUnknownCameraRequirements = false;
        this._hasStaleRequirements = false;
        this._hasCameraOverride = false;
        this._disable();
        let enablePrePass = false;
        let applyByPostProcess = false;
        if (this._scene._depthPeelingRenderer && this._scene.useOrderIndependentTransparency) {
            this._scene._depthPeelingRenderer.setPrePassRenderer(this);
            enablePrePass = true;
        }
        this._materialIdsForUpdate.length = 0;
        for (let i = 0; i < this._scene.materials.length; i++) {
            this._materialIdsForUpdate.push(this._scene.materials[i].uniqueId);
            if (this._scene.materials[i].setPrePassRenderer(this)) {
                enablePrePass = true;
            }
        }
        for (let i = 0; enablePrePass && i < this._sceneTargets.length; i++) {
            this._setRenderTargetEnabled(this._sceneTargets[i], true);
        }
        let postProcesses;
        for (let i = 0; i < this.renderTargets.length; i++) {
            postProcesses = this._getPostProcessesForUpdate(this.renderTargets[i], camera, inheritedCamera, cameras, usePlanned);
            if (!postProcesses) {
                continue;
            }
            const postProcessesSource = postProcesses;
            postProcesses = this._postProcessesForUpdate;
            postProcesses.length = 0;
            for (let j = 0; j < postProcessesSource.length; j++) {
                const postProcess = postProcessesSource[j];
                if (postProcess) {
                    postProcesses.push(postProcess);
                }
            }
            if (postProcesses) {
                for (let j = 0; j < postProcesses.length; j++) {
                    if (postProcesses[j].setPrePassRenderer(this)) {
                        this._setRenderTargetEnabled(this.renderTargets[i], true);
                        enablePrePass = true;
                    }
                    if (this._hasCustomRegistration(postProcesses[j])) {
                        this._hasUnknownCameraRequirements = true;
                    }
                }
                if (this._hasImageProcessing(postProcesses)) {
                    applyByPostProcess = true;
                }
            }
        }
        // (holds no post-process past the update)
        this._plannedPostProcesses.length = 0;
        if (usePlanned && this._plan) {
            this._plan.changed = false;
        }
        if (this.defaultRT.enabled) {
            for (let i = 1; i < this._sceneTargets.length; i++) {
                this._setRenderTargetEnabled(this._sceneTargets[i], true);
            }
        }
        // The scene no longer renders a prepass (a render target texture still can): only the default target is kept
        for (let i = this._sceneTargets.length - 1; i > 0 && !this.defaultRT.enabled; i--) {
            this._sceneTargets[i].dispose();
        }
        // Collected after registration, so the requirements are those of the installed effect configurations.
        this._collectCameraRequirements(camera, inheritedCamera, cameras, usePlanned);
        this._markAllMaterialsAsPrePassDirty();
        this._isDirty = false;
        if (enablePrePass) {
            this._enable();
        }
        // A render target created after the requirements were recorded is configured by the next check.
        if (this._cameraRequirements.length !== this.renderTargets.length) {
            this._hasStaleRequirements = true;
        }
        return applyByPostProcess;
    }
    _markAllMaterialsAsPrePassDirty() {
        const materials = this._scene.materials;
        for (let i = 0; i < materials.length; i++) {
            materials[i].markAsDirty(Material.PrePassDirtyFlag);
        }
    }
    /**
     * Disposes the prepass renderer.
     */
    dispose() {
        this._scene._setPreviousWorldMatricesRequired(this, false);
        if (this._releaseRenderPassObserver) {
            this._engine._onReleaseRenderPassObservable?.remove(this._releaseRenderPassObserver);
            this._releaseRenderPassObserver = null;
        }
        for (const suspendedPassId of this._suspendedRenderPassIds.values()) {
            this._engine.releaseRenderPassId(suspendedPassId);
        }
        this._suspendedRenderPassIds.clear();
        this._baseRenderPassIds.clear();
        for (let i = this.renderTargets.length - 1; i >= 0; i--) {
            this.renderTargets[i].dispose();
        }
        this._plan = null;
        for (let i = 0; i < this._effectConfigurations.length; i++) {
            if (this._effectConfigurations[i].dispose) {
                this._effectConfigurations[i].dispose();
            }
        }
    }
}
/**
 * @internal
 */
PrePassRenderer._SceneComponentInitialization = (_) => {
    throw _WarnImport("PrePassRendererSceneComponent");
};
/**
 * Describes the types and formats of the textures used by the pre-pass renderer, indexed by texture type (Constants.PREPASS_XXX_TEXTURE_TYPE).
 * The albedo and normalized view depth entries only keep the following types at their index: the pre-pass renderer doesn't provide them.
 */
PrePassRenderer.TextureFormats = [
    {
        purpose: Constants.PREPASS_IRRADIANCE_LEGACY_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_IrradianceLegacy",
    },
    {
        purpose: Constants.PREPASS_POSITION_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Position",
    },
    {
        purpose: Constants.PREPASS_VELOCITY_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Velocity",
    },
    {
        purpose: Constants.PREPASS_REFLECTIVITY_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Reflectivity",
    },
    {
        purpose: Constants.PREPASS_COLOR_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Color",
    },
    {
        purpose: Constants.PREPASS_DEPTH_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_FLOAT,
        format: Constants.TEXTUREFORMAT_R,
        name: "prePass_Depth",
    },
    {
        purpose: Constants.PREPASS_NORMAL_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Normal",
    },
    {
        purpose: Constants.PREPASS_ALBEDO_SQRT_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Albedo",
    },
    {
        purpose: Constants.PREPASS_WORLD_NORMAL_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_WorldNormal",
    },
    {
        purpose: Constants.PREPASS_LOCAL_POSITION_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_LocalPosition",
    },
    {
        purpose: Constants.PREPASS_SCREENSPACE_DEPTH_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_FLOAT,
        format: Constants.TEXTUREFORMAT_R,
        name: "prePass_ScreenDepth",
    },
    {
        purpose: Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_VelocityLinear",
    },
    {
        purpose: Constants.PREPASS_ALBEDO_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_AlbedoColor",
    },
    {
        purpose: Constants.PREPASS_NORMALIZED_VIEW_DEPTH_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_R,
        name: "prePass_NormalizedViewDepth",
    },
    {
        purpose: Constants.PREPASS_IRRADIANCE_TEXTURE_TYPE,
        type: Constants.TEXTURETYPE_HALF_FLOAT,
        format: Constants.TEXTUREFORMAT_RGBA,
        name: "prePass_Irradiance",
    },
];
// The renders of the scene during which a target of the scene that no camera renders through is kept before it is released: like the
// texture cache of a post-process, it lets a camera that is not rendered in every frame find its target again
PrePassRenderer._UnusedSceneTargetRenders = 100;
