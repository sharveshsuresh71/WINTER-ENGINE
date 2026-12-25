/** This file must only contain pure code and pure imports */
import { Observable } from "../../Misc/observable.pure";
import { Matrix, Vector3 } from "../../Maths/math.vector.pure";
import { Texture } from "../../Materials/Textures/texture.pure";
import { ThinTexture } from "./thinTexture";
import { PostProcessManager } from "../../PostProcesses/postProcessManager";
import { Constants } from "../../Engines/constants";
import { FloorPOT, NearestPOT } from "../../Misc/tools.functions";
import { RegisterAbstractEngineTexture } from "../../Engines/AbstractEngine/abstractEngine.texture.pure";
import { Logger } from "../../Misc/logger";
import { ObjectRenderer } from "core/Rendering/objectRenderer";
import { Effect } from "../effect.pure";
/**
 * This Helps creating a texture that will be created from a camera in your scene.
 * It is basically a dynamic texture that could be used to create special effects for instance.
 * Actually, It is the base of lot of effects in the framework like post process, shadows, effect layers and rendering pipelines...
 */
export class RenderTargetTexture extends Texture {
    /**
     * Use this predicate to dynamically define the list of mesh you want to render.
     * If set, the renderList property will be overwritten.
     */
    get renderListPredicate() {
        return this._objectRenderer.renderListPredicate;
    }
    set renderListPredicate(value) {
        this._objectRenderer.renderListPredicate = value;
    }
    /**
     * Use this list to define the list of mesh you want to render.
     */
    get renderList() {
        return this._objectRenderer.renderList;
    }
    set renderList(value) {
        this._objectRenderer.renderList = value;
    }
    /**
     * Define the list of particle systems to render in the texture. If not provided, will render all the particle systems of the scene.
     * Note that the particle systems are rendered only if renderParticles is set to true.
     */
    get particleSystemList() {
        return this._objectRenderer.particleSystemList;
    }
    set particleSystemList(value) {
        this._objectRenderer.particleSystemList = value;
    }
    /**
     * Use this function to overload the renderList array at rendering time.
     * Return null to render with the current renderList, else return the list of meshes to use for rendering.
     * For 2DArray RTT, layerOrFace is the index of the layer that is going to be rendered, else it is the faceIndex of
     * the cube (if the RTT is a cube, else layerOrFace=0).
     * The renderList passed to the function is the current render list (the one that will be used if the function returns null).
     * The length of this list is passed through renderListLength: don't use renderList.length directly because the array can
     * hold dummy elements!
     */
    get getCustomRenderList() {
        return this._objectRenderer.getCustomRenderList;
    }
    set getCustomRenderList(value) {
        this._objectRenderer.getCustomRenderList = value;
    }
    /**
     * Define if particles should be rendered in your texture (default: true).
     */
    get renderParticles() {
        return this._objectRenderer.renderParticles;
    }
    set renderParticles(value) {
        this._objectRenderer.renderParticles = value;
    }
    /**
     * Define if sprites should be rendered in your texture (default: false).
     */
    get renderSprites() {
        return this._objectRenderer.renderSprites;
    }
    set renderSprites(value) {
        this._objectRenderer.renderSprites = value;
    }
    /**
     * Define if bounding box rendering should be enabled (still subject to Mesh.showBoundingBox or scene.forceShowBoundingBoxes). (Default: false).
     */
    get enableBoundingBoxRendering() {
        return this._objectRenderer.enableBoundingBoxRendering;
    }
    set enableBoundingBoxRendering(value) {
        this._objectRenderer.enableBoundingBoxRendering = value;
    }
    /**
     * Define if outline/overlay rendering should be enabled (still subject to Mesh.renderOutline/Mesh.renderOverlay). (Default: true).
     */
    get enableOutlineRendering() {
        return this._objectRenderer.enableOutlineRendering;
    }
    set enableOutlineRendering(value) {
        this._objectRenderer.enableOutlineRendering = value;
    }
    /**
     * Force checking the layerMask property even if a custom list of meshes is provided (ie. if renderList is not undefined) (default: false).
     */
    get forceLayerMaskCheck() {
        return this._objectRenderer.forceLayerMaskCheck;
    }
    set forceLayerMaskCheck(value) {
        this._objectRenderer.forceLayerMaskCheck = value;
    }
    /**
     * Define the camera used to render the texture.
     */
    get activeCamera() {
        return this._objectRenderer.activeCamera;
    }
    set activeCamera(value) {
        this._objectRenderer.activeCamera = value;
    }
    /**
     * Define the camera used to calculate the LOD of the objects.
     * If not defined, activeCamera will be used. If not defined nor activeCamera, scene's active camera will be used.
     */
    get cameraForLOD() {
        return this._objectRenderer.cameraForLOD;
    }
    set cameraForLOD(value) {
        this._objectRenderer.cameraForLOD = value;
    }
    /**
     * If true, the renderer will render all objects without any image processing applied.
     * If false (default value), the renderer will use the current setting of the scene's image processing configuration.
     */
    get disableImageProcessing() {
        return this._objectRenderer.disableImageProcessing;
    }
    set disableImageProcessing(value) {
        this._objectRenderer.disableImageProcessing = value;
    }
    /**
     * Override the mesh isReady function with your own one.
     */
    get customIsReadyFunction() {
        return this._objectRenderer.customIsReadyFunction;
    }
    set customIsReadyFunction(value) {
        this._objectRenderer.customIsReadyFunction = value;
    }
    /**
     * Override the render function of the texture with your own one.
     */
    get customRenderFunction() {
        return this._objectRenderer.customRenderFunction;
    }
    set customRenderFunction(value) {
        this._objectRenderer.customRenderFunction = value;
    }
    /**
     * Post-processes for this render target
     */
    get postProcesses() {
        return this._postProcesses;
    }
    get _prePassEnabled() {
        return !!this._prePassRenderTarget && this._prePassRenderTarget.enabled;
    }
    /**
     * True during a render of this texture that its scheduler asked for (the scene, a camera, the frame graph), false during a render by
     * hand (render() called by the app, from an observer say, even during the render of another texture)
     * @internal
     */
    get _isRenderScheduled() {
        return this._objectRenderer._renderScheduled;
    }
    /**
     * Set a after unbind callback in the texture.
     * This has been kept for backward compatibility and use of onAfterUnbindObservable is recommended.
     */
    set onAfterUnbind(callback) {
        if (this._onAfterUnbindObserver) {
            this.onAfterUnbindObservable.remove(this._onAfterUnbindObserver);
        }
        this._onAfterUnbindObserver = this.onAfterUnbindObservable.add(callback);
    }
    /**
     * An event triggered before rendering the texture
     */
    get onBeforeRenderObservable() {
        return this._objectRenderer.onBeforeRenderObservable;
    }
    /**
     * Set a before render callback in the texture.
     * This has been kept for backward compatibility and use of onBeforeRenderObservable is recommended.
     */
    set onBeforeRender(callback) {
        if (this._onBeforeRenderObserver) {
            this.onBeforeRenderObservable.remove(this._onBeforeRenderObserver);
        }
        this._onBeforeRenderObserver = this.onBeforeRenderObservable.add(callback);
    }
    /**
     * An event triggered after rendering the texture
     */
    get onAfterRenderObservable() {
        return this._objectRenderer.onAfterRenderObservable;
    }
    /**
     * Set a after render callback in the texture.
     * This has been kept for backward compatibility and use of onAfterRenderObservable is recommended.
     */
    set onAfterRender(callback) {
        if (this._onAfterRenderObserver) {
            this.onAfterRenderObservable.remove(this._onAfterRenderObserver);
        }
        this._onAfterRenderObserver = this.onAfterRenderObservable.add(callback);
    }
    /**
     * Set a clear callback in the texture.
     * This has been kept for backward compatibility and use of onClearObservable is recommended.
     */
    set onClear(callback) {
        if (this._onClearObserver) {
            this.onClearObservable.remove(this._onClearObserver);
        }
        this._onClearObserver = this.onClearObservable.add(callback);
    }
    /** @internal */
    get _waitingRenderList() {
        return this._objectRenderer._waitingRenderList;
    }
    /** @internal */
    set _waitingRenderList(value) {
        this._objectRenderer._waitingRenderList = value;
    }
    /**
     * Whether this texture, when it has no camera of its own and the scene's camera renders both eyes at once (multiview), renders the view of
     * each eye in a layer of a texture array, which the materials sampling it in projection mode (refraction, mirror reflection) sample
     * for each eye. Otherwise both eyes see the view of the left eye. The texture then no longer renders itself (it keeps the image it
     * rendered last): only set it when the texture is sampled by such materials only (standard, PBR, OpenPBR and background materials).
     * Mirror textures and the transmission of glTF materials set it.
     */
    get renderEyeLayersInMultiview() {
        return this._renderEyeLayersInMultiview;
    }
    set renderEyeLayersInMultiview(value) {
        this._renderEyeLayersInMultiview = value;
    }
    /**
     * @internal
     * The views of the eyes of the multiview camera that rendered this texture last, one per layer, if it rendered them (see
     * _renderEyeLayersInMultiview): null once it renders without them. Each eye's view is rendered with the matrices of that eye.
     */
    get _eyeLayersTexture() {
        return this._eyeLayers?.texture ?? null;
    }
    /**
     * @internal
     * The number of eyes whose views this texture holds (see _renderEyeTargetsInMultiview): 0 once it renders without them
     */
    get _eyeTargetCount() {
        return this._eyeTargets?.targets.length ?? 0;
    }
    /**
     * Current render pass id of the render target texture. Note it can change over the rendering as there's a separate id for each face of a cube / each layer of an array layer!
     */
    get renderPassId() {
        return this._objectRenderer.renderPassId;
    }
    /**
     * Gets the render pass ids used by the render target texture. For a single render target the array length will be 1, for a cube texture it will be 6 and for
     * a 2D texture array it will return an array of ids the size of the 2D texture array
     */
    get renderPassIds() {
        return this._objectRenderer.renderPassIds;
    }
    /**
     * Gets the current value of the refreshId counter
     */
    get currentRefreshId() {
        return this._objectRenderer.currentRefreshId;
    }
    /**
     * Sets a specific material to be used to render a mesh/a list of meshes in this render target texture
     * @param mesh mesh or array of meshes
     * @param material material or array of materials to use for this render pass. If undefined is passed, no specific material will be used but the regular material instead (mesh.material). It's possible to provide an array of materials to use a different material for each rendering in the case of a cube texture (6 rendering) and a 2D texture array (as many rendering as the length of the array)
     */
    setMaterialForRendering(mesh, material) {
        this._objectRenderer.setMaterialForRendering(mesh, material);
    }
    /**
     * Define if the texture has multiple draw buffers or if false a single draw buffer.
     */
    get isMulti() {
        return this._renderTarget?.isMulti ?? false;
    }
    /**
     * Gets render target creation options that were used.
     */
    get renderTargetOptions() {
        return this._renderTargetOptions;
    }
    /**
     * Gets the render target wrapper associated with this render target
     */
    get renderTarget() {
        return this._renderTarget;
    }
    _onRatioRescale() {
        if (this._sizeRatio) {
            this.resize(this._initialSizeParameter);
        }
    }
    /**
     * Gets or sets the size of the bounding box associated with the texture (when in cube mode)
     * When defined, the cubemap will switch to local mode
     * @see https://community.arm.com/graphics/b/blog/posts/reflections-based-on-local-cubemaps-in-unity
     * @example https://www.babylonjs-playground.com/#RNASML
     */
    set boundingBoxSize(value) {
        if (this._boundingBoxSize && this._boundingBoxSize.equals(value)) {
            return;
        }
        this._boundingBoxSize = value;
        const scene = this.getScene();
        if (scene) {
            scene.markAllMaterialsAsDirty(Constants.MATERIAL_TextureDirtyFlag);
        }
    }
    get boundingBoxSize() {
        return this._boundingBoxSize;
    }
    /**
     * In case the RTT has been created with a depth texture, get the associated
     * depth texture.
     * Otherwise, return null.
     */
    get depthStencilTexture() {
        return this._renderTarget?._depthStencilTexture ?? null;
    }
    /** @internal */
    constructor(name, size, scene, generateMipMaps = false, doNotChangeAspectRatio = true, type = Constants.TEXTURETYPE_UNSIGNED_BYTE, isCube = false, samplingMode = Texture.TRILINEAR_SAMPLINGMODE, generateDepthBuffer = true, generateStencilBuffer = false, isMulti = false, format = Constants.TEXTUREFORMAT_RGBA, delayAllocation = false, samples, creationFlags, noColorAttachment = false, useSRGBBuffer = false) {
        let colorAttachment = undefined;
        let gammaSpace = true;
        let existingObjectRenderer = undefined;
        let enableClusteredLights = false;
        if (typeof generateMipMaps === "object") {
            const options = generateMipMaps;
            generateMipMaps = !!options.generateMipMaps;
            doNotChangeAspectRatio = options.doNotChangeAspectRatio ?? true;
            type = options.type ?? Constants.TEXTURETYPE_UNSIGNED_BYTE;
            isCube = !!options.isCube;
            samplingMode = options.samplingMode ?? Texture.TRILINEAR_SAMPLINGMODE;
            generateDepthBuffer = options.generateDepthBuffer ?? true;
            generateStencilBuffer = !!options.generateStencilBuffer;
            isMulti = !!options.isMulti;
            format = options.format ?? Constants.TEXTUREFORMAT_RGBA;
            delayAllocation = !!options.delayAllocation;
            samples = options.samples;
            creationFlags = options.creationFlags;
            noColorAttachment = !!options.noColorAttachment;
            useSRGBBuffer = !!options.useSRGBBuffer;
            colorAttachment = options.colorAttachment;
            gammaSpace = options.gammaSpace ?? gammaSpace;
            existingObjectRenderer = options.existingObjectRenderer;
            enableClusteredLights = !!options.enableClusteredLights;
        }
        super(null, scene, !generateMipMaps, undefined, samplingMode, undefined, undefined, undefined, undefined, format);
        /**
         * Define if the camera viewport should be respected while rendering the texture or if the render should be done to the entire texture.
         */
        this.ignoreCameraViewport = false;
        /**
         * True while a render of this texture leaves the preparation of the post-processes of its camera to its prepass, which prepares them
         * before the texture draws, once its prepass target is their input (see PrePassRenderer._beforeDraw)
         * @internal
         */
        this._prePassPreparesFrame = false;
        /**
         * An event triggered before the texture is bound to the output.
         */
        this.onBeforeBindObservable = new Observable();
        /**
         * An event triggered after the texture is unbound.
         */
        this.onAfterUnbindObservable = new Observable();
        /**
         * An event triggered after the texture clear
         */
        this.onClearObservable = new Observable();
        /**
         * An event triggered when the texture is resized.
         */
        this.onResizeObservable = new Observable();
        /** @internal */
        this._cleared = false;
        /**
         * @internal
         * When set to an integer in 0..5 on a cubemap RTT, `render()` renders only that single face per call
         * (ignored while `engine.snapshotRendering` is active so snapshot bundles stay aligned across frames).
         * On backends that support per-face cubemap mip generation (WebGPU), only that face's mip chain is updated;
         * on whole-cubemap backends (WebGL), single-face mode treats updates as an ordered 0..5 sweep ending at
         * face 5, and callers performing partial or out-of-order updates can call `_flushCubeMipMaps()` to rebuild
         * the cubemap mipmaps once their batch finishes.
         */
        this._singleCubeFaceIndex = -1;
        this._cubeMipMapsDirty = false;
        /**
         * Skip the initial clear of the rtt at the beginning of the frame render loop
         */
        this.skipInitialClear = false;
        this._samples = 1;
        this._canRescale = true;
        this._renderTarget = null;
        this._dontDisposeObjectRenderer = false;
        this._eyeLayers = null;
        // the eye layers are being rendered: their mipmaps are generated once, after the last eye
        this._renderingEyeLayers = false;
        /**
         * @internal
         * Set by the owner of a capture that materials sample in screen space for each eye (the opaque background of transmission), when
         * nothing else uses the texture itself: when a camera renders both eyes at once (multiview), the texture then renders each eye's
         * view in a layer of _eyeLayersTexture instead of rendering itself, which keeps the image it rendered last.
         */
        this._renderEyeLayersInMultiview = false;
        /**
         * @internal
         * Tells whether everything sampling this texture samples its eye layers, when its owner cannot guarantee it (a mirror can be the
         * reflection of any material): it renders them only then, else it renders itself (the view of the left eye)
         */
        this._eyeLayersAreSampled = null;
        /**
         * @internal
         * Set by the owner of a texture the post-processes sample in screen space (a geometry buffer, a depth map): when a camera renders both
         * eyes at once (multiview), the texture renders the view of each eye, with the matrices of the eye, into a render target of the eye (the
         * left eye's is the texture's own), and holds the view of an eye while the post-processes of that eye run (_useEyeTarget).
         */
        this._renderEyeTargetsInMultiview = false;
        /**
         * @internal
         * Tells whether the views of the eyes (see _renderEyeTargetsInMultiview) are used in this frame, when only some consumers of the texture
         * use them (the post-processes of the eyes, for a depth map): the texture renders the view of the left eye otherwise, once
         */
        this._eyeTargetsAreUsed = null;
        // the render targets of the eyes (the left eye's is the texture's own), for the render target of the texture they were created for
        this._eyeTargets = null;
        this._currentEye = 0;
        /**
         * Gets or sets the center of the bounding box associated with the texture (when in cube mode)
         * It must define where the camera used to render the texture is set
         */
        this.boundingBoxPosition = Vector3.Zero();
        /** @internal */
        this._disableEngineStages = false; // TODO: remove this when the shadow generator task (frame graph) is reworked (see https://github.com/BabylonJS/Babylon.js/pull/15962#discussion_r1874417607)
        this._dumpToolsLoading = false;
        scene = this.getScene();
        if (!scene) {
            return;
        }
        const engine = this.getScene().getEngine();
        this._gammaSpace = gammaSpace;
        this._coordinatesMode = Texture.PROJECTION_MODE;
        this.name = name;
        this.isRenderTarget = true;
        this._initialSizeParameter = size;
        this._dontDisposeObjectRenderer = !!existingObjectRenderer;
        this._processSizeParameter(size);
        this._objectRenderer =
            existingObjectRenderer ??
                new ObjectRenderer(name, scene, {
                    numPasses: isCube ? 6 : this.getRenderLayers() || 1,
                    doNotChangeAspectRatio,
                    enableClusteredLights,
                });
        this._onBeforeRenderingManagerRenderObserver = this._objectRenderer.onBeforeRenderingManagerRenderObservable.add(() => {
            // One of the actions below can dispose this RTT, so capture the scene first.
            const scene = this._scene;
            // Before clear
            if (!this._disableEngineStages) {
                for (const step of scene._beforeRenderTargetClearStage) {
                    step.action(this, this._currentFaceIndex, this._currentLayer);
                }
            }
            // The prepass does not render this draw after all (the stages above created its target and updated the prepass, and left that
            // target disabled; or opted out since): prepared as without a prepass
            if (this._prePassPreparesFrame && (!this._prePassEnabled || this.noPrePassRenderer)) {
                this._prePassPreparesFrame = false;
                scene.prePassRenderer?._unlinkCameraInput();
                this._prepareFrame(scene, this._currentFaceIndex, this._currentLayer, true);
            }
            // Clear
            if (this.onClearObservable.hasObservers()) {
                this.onClearObservable.notifyObservers(engine);
            }
            else if (!this.skipInitialClear) {
                engine.clear(this.clearColor ?? scene.clearColor, true, true, true);
            }
            if (!this._doNotChangeAspectRatio) {
                scene.updateTransformMatrix(true);
            }
            // Before Camera Draw
            if (!this._disableEngineStages) {
                for (const step of scene._beforeRenderTargetDrawStage) {
                    step.action(this, this._currentFaceIndex, this._currentLayer);
                }
            }
            if (engine._debugPushGroup) {
                engine._debugPushGroup(`Render to ${this.name} (face #${this._currentFaceIndex} layer #${this._currentLayer})`);
            }
        });
        this._onAfterRenderingManagerRenderObserver = this._objectRenderer.onAfterRenderingManagerRenderObservable.add(() => {
            if (engine._debugPopGroup) {
                engine._debugPopGroup();
            }
            // After Camera Draw
            if (!this._disableEngineStages) {
                for (const step of this._scene._afterRenderTargetDrawStage) {
                    step.action(this, this._currentFaceIndex, this._currentLayer);
                }
            }
            const saveGenerateMipMaps = this._texture?.generateMipMaps ?? false;
            if (this._texture) {
                this._texture.generateMipMaps = false; // if left true, the mipmaps will be generated (if this._texture.generateMipMaps = true) when the first post process binds its own RTT: by doing so it will unbind the current RTT,
                // which will trigger a mipmap generation. We don't want this because it's a wasted work, we will do an unbind of the current RTT at the end of the process (see unbindFrameBuffer) which will
                // trigger the generation of the final mipmaps
            }
            if (this._postProcessManager) {
                this._postProcessManager._finalizeFrame(false, this._renderTarget ?? undefined, this._currentFaceIndex, this._postProcesses, this.ignoreCameraViewport, this._currentLayer);
            }
            else if (this._currentUseCameraPostProcess) {
                this._scene.postProcessManager._finalizeFrame(false, this._renderTarget ?? undefined, this._currentFaceIndex, undefined, false, this._currentLayer);
            }
            if (!this._disableEngineStages) {
                for (const step of this._scene._afterRenderTargetPostProcessStage) {
                    step.action(this, this._currentFaceIndex, this._currentLayer);
                }
            }
            if (this._texture) {
                this._texture.generateMipMaps = saveGenerateMipMaps;
            }
            if (!this._doNotChangeAspectRatio) {
                this._scene.updateTransformMatrix(true);
            }
            // Dump ?
            if (this._currentDumpForDebug) {
                if (!this._dumpTools) {
                    Logger.Error("dumpTools module is still being loaded. To speed up the process import dump tools directly in your project");
                }
                else {
                    // eslint-disable-next-line @typescript-eslint/no-floating-promises
                    this._dumpTools.DumpFramebuffer(this.getRenderWidth(), this.getRenderHeight(), engine);
                }
            }
        });
        this._onFastPathRenderObserver = this._objectRenderer.onFastPathRenderObservable.add(() => {
            if (this.onClearObservable.hasObservers()) {
                this.onClearObservable.notifyObservers(engine);
            }
            else {
                if (!this.skipInitialClear) {
                    engine.clear(this.clearColor || this._scene.clearColor, true, true, true);
                }
            }
        });
        this._resizeObserver = engine.onResizeObservable.add(() => { });
        this._generateMipMaps = generateMipMaps ? true : false;
        this._doNotChangeAspectRatio = doNotChangeAspectRatio;
        if (isMulti) {
            return;
        }
        this._renderTargetOptions = {
            generateMipMaps: generateMipMaps,
            type: type,
            format: this._format ?? undefined,
            samplingMode: this.samplingMode,
            generateDepthBuffer: generateDepthBuffer,
            generateStencilBuffer: generateStencilBuffer,
            samples,
            creationFlags,
            noColorAttachment: noColorAttachment,
            useSRGBBuffer,
            colorAttachment: colorAttachment,
            label: this.name,
        };
        if (this.samplingMode === Texture.NEAREST_SAMPLINGMODE) {
            this.wrapU = Texture.CLAMP_ADDRESSMODE;
            this.wrapV = Texture.CLAMP_ADDRESSMODE;
        }
        if (!delayAllocation) {
            if (isCube) {
                this._renderTarget = scene.getEngine().createRenderTargetCubeTexture(this.getRenderSize(), this._renderTargetOptions);
                this.coordinatesMode = Texture.INVCUBIC_MODE;
                this._textureMatrix = Matrix.Identity();
            }
            else {
                this._renderTarget = scene.getEngine().createRenderTargetTexture(this._size, this._renderTargetOptions);
            }
            this._texture = this._renderTarget.texture;
            if (samples !== undefined) {
                this.samples = samples;
            }
        }
    }
    /**
     * Creates a depth stencil texture.
     * This is only available in WebGL 2 or with the depth texture extension available.
     * @param comparisonFunction Specifies the comparison function to set on the texture. If 0 or undefined, the texture is not in comparison mode (default: 0)
     * @param bilinearFiltering Specifies whether or not bilinear filtering is enable on the texture (default: true)
     * @param generateStencil Specifies whether or not a stencil should be allocated in the texture (default: false)
     * @param samples sample count of the depth/stencil texture (default: 1)
     * @param format format of the depth texture (default: Constants.TEXTUREFORMAT_DEPTH32_FLOAT)
     * @param label defines the label of the texture (for debugging purpose)
     */
    createDepthStencilTexture(comparisonFunction = 0, bilinearFiltering = true, generateStencil = false, samples = 1, format = Constants.TEXTUREFORMAT_DEPTH32_FLOAT, label) {
        this._renderTarget?.createDepthStencilTexture(comparisonFunction, bilinearFiltering, generateStencil, samples, format, label);
    }
    _processSizeParameter(size) {
        if (size.ratio) {
            this._sizeRatio = size.ratio;
            const engine = this._getEngine();
            this._size = {
                width: this._bestReflectionRenderTargetDimension(engine.getRenderWidth(), this._sizeRatio),
                height: this._bestReflectionRenderTargetDimension(engine.getRenderHeight(), this._sizeRatio),
            };
        }
        else {
            this._size = size;
        }
    }
    /**
     * Define the number of samples to use in case of MSAA.
     * It defaults to one meaning no MSAA has been enabled.
     */
    get samples() {
        return this._renderTarget?.samples ?? this._samples;
    }
    set samples(value) {
        if (this._renderTarget) {
            this._samples = this._renderTarget.setSamples(value);
        }
    }
    /**
     * Adds a post process to the render target rendering passes.
     * @param postProcess define the post process to add
     */
    addPostProcess(postProcess) {
        if (!this._postProcessManager) {
            const scene = this.getScene();
            if (!scene) {
                return;
            }
            this._postProcessManager = new PostProcessManager(scene);
            this._postProcesses = new Array();
        }
        this._postProcesses.push(postProcess);
        this._postProcesses[0].autoClear = false;
    }
    /**
     * Clear all the post processes attached to the render target
     * @param dispose define if the cleared post processes should also be disposed (false by default)
     */
    clearPostProcesses(dispose = false) {
        if (!this._postProcesses) {
            return;
        }
        if (dispose) {
            for (const postProcess of this._postProcesses) {
                postProcess.dispose();
            }
        }
        this._postProcesses = [];
    }
    /**
     * Remove one of the post process from the list of attached post processes to the texture
     * @param postProcess define the post process to remove from the list
     */
    removePostProcess(postProcess) {
        if (!this._postProcesses) {
            return;
        }
        const index = this._postProcesses.indexOf(postProcess);
        if (index === -1) {
            return;
        }
        this._postProcesses.splice(index, 1);
        if (this._postProcesses.length > 0) {
            this._postProcesses[0].autoClear = false;
        }
    }
    /**
     * Resets the refresh counter of the texture and start bak from scratch.
     * Could be useful to regenerate the texture if it is setup to render only once.
     */
    resetRefreshCounter() {
        this._objectRenderer.resetRefreshCounter();
    }
    /**
     * Define the refresh rate of the texture or the rendering frequency.
     * Use 0 to render just once, 1 to render on every frame, 2 to render every two frames and so on...
     */
    get refreshRate() {
        return this._objectRenderer.refreshRate;
    }
    set refreshRate(value) {
        this._objectRenderer.refreshRate = value;
    }
    /** @internal */
    _shouldRender() {
        return this._objectRenderer.shouldRender();
    }
    /**
     * Gets the actual render size of the texture.
     * @returns the width of the render size
     */
    getRenderSize() {
        return this.getRenderWidth();
    }
    /**
     * Gets the actual render width of the texture.
     * @returns the width of the render size
     */
    getRenderWidth() {
        if (this._size.width) {
            return this._size.width;
        }
        return this._size;
    }
    /**
     * Gets the actual render height of the texture.
     * @returns the height of the render size
     */
    getRenderHeight() {
        if (this._size.width) {
            return this._size.height;
        }
        return this._size;
    }
    /**
     * Gets the actual number of layers of the texture or, in the case of a 3D texture, return the depth.
     * @returns the number of layers
     */
    getRenderLayers() {
        const layers = this._size.layers;
        if (layers) {
            return layers;
        }
        const depth = this._size.depth;
        if (depth) {
            return depth;
        }
        return 0;
    }
    /**
     * Don't allow this render target texture to rescale. Mainly used to prevent rescaling by the scene optimizer.
     */
    disableRescaling() {
        this._canRescale = false;
    }
    /**
     * Get if the texture can be rescaled or not.
     */
    get canRescale() {
        return this._canRescale;
    }
    /**
     * Resize the texture using a ratio.
     * @param ratio the ratio to apply to the texture size in order to compute the new target size
     */
    scale(ratio) {
        const newSize = Math.max(1, this.getRenderSize() * ratio);
        this.resize(newSize);
    }
    /**
     * Get the texture reflection matrix used to rotate/transform the reflection.
     * @returns the reflection matrix
     */
    getReflectionTextureMatrix() {
        if (this.isCube) {
            return this._textureMatrix;
        }
        return super.getReflectionTextureMatrix();
    }
    /**
     * Resize the texture to a new desired size.
     * Be careful as it will recreate all the data in the new texture.
     * @param size Define the new size. It can be:
     *   - a number for squared texture,
     *   - an object containing { width: number, height: number }
     *   - or an object containing a ratio { ratio: number }
     */
    resize(size) {
        const wasCube = this.isCube;
        this._disposeEyeTargets();
        this._renderTarget?.dispose();
        this._renderTarget = null;
        this._cleared = false;
        this._cubeMipMapsDirty = false;
        this._disposeEyeLayers();
        const scene = this.getScene();
        if (!scene) {
            return;
        }
        this._processSizeParameter(size);
        if (wasCube) {
            this._renderTarget = scene.getEngine().createRenderTargetCubeTexture(this.getRenderSize(), this._renderTargetOptions);
        }
        else {
            this._renderTarget = scene.getEngine().createRenderTargetTexture(this._size, this._renderTargetOptions);
        }
        this._texture = this._renderTarget.texture;
        if (this._renderTargetOptions.samples !== undefined) {
            this.samples = this._renderTargetOptions.samples;
        }
        if (this.onResizeObservable.hasObservers()) {
            this.onResizeObservable.notifyObservers(this);
        }
    }
    /**
     * Renders all the objects from the render list into the texture.
     * @param useCameraPostProcess Define if camera post processes should be used during the rendering
     * @param dumpForDebug Define if the rendering result should be dumped (copied) for debugging purpose
     */
    render(useCameraPostProcess = false, dumpForDebug = false) {
        this._render(useCameraPostProcess, dumpForDebug);
    }
    /**
     * This function will check if the render target texture can be rendered (textures are loaded, shaders are compiled)
     * @returns true if all required resources are ready
     */
    isReadyForRendering() {
        if (!this._dumpToolsLoading) {
            this._dumpToolsLoading = true;
            // avoid a static import to allow ignoring the import in some cases
            // eslint-disable-next-line @typescript-eslint/no-floating-promises, github/no-then
            import("../../Misc/dumpTools.pure").then((module) => (this._dumpTools = module));
        }
        const scene = this.getScene();
        const engine = scene.getEngine();
        // The effects requested while the target prepares and checks its own content are requests of the target. The bind and unbind
        // observers stay outside of that: an application can request effects of the ordinary scene from them.
        engine._renderTargetWorkDepth++;
        try {
            this._objectRenderer.prepareRenderList();
        }
        finally {
            engine._renderTargetWorkDepth--;
        }
        // no draw: the view histories must not advance
        const viewHistoryIsReadOnly = scene._viewHistoryIsReadOnly;
        scene._viewHistoryIsReadOnly = true;
        this._notifyOutsideRenderTargetWork(engine, this.onBeforeBindObservable);
        // the passes of the eyes are alike: the first one tells if they are ready
        const eyes = this._getMultiviewEyes();
        const activeCamera = this._objectRenderer.activeCamera;
        let isReady;
        engine._renderTargetWorkDepth++;
        try {
            if (eyes) {
                this._objectRenderer.activeCamera = eyes[0];
            }
            this._objectRenderer.initRender(this.getRenderWidth(), this.getRenderHeight());
            isReady = this._objectRenderer._checkReadiness();
        }
        finally {
            engine._renderTargetWorkDepth--;
        }
        this._notifyOutsideRenderTargetWork(engine, this.onAfterUnbindObservable);
        this._objectRenderer.finishRender();
        if (eyes) {
            this._objectRenderer.activeCamera = activeCamera;
        }
        scene._viewHistoryIsReadOnly = viewHistoryIsReadOnly;
        return isReady;
    }
    _render(useCameraPostProcess = false, dumpForDebug = false) {
        const scene = this.getScene();
        if (!scene) {
            return;
        }
        if (this.useCameraPostProcesses !== undefined) {
            useCameraPostProcess = this.useCameraPostProcesses;
        }
        const engine = scene.getEngine();
        if (engine._debugPushGroup) {
            engine._debugPushGroup(`Render to ${this.name}`);
        }
        engine._renderTargetWorkDepth++;
        try {
            this._objectRenderer.prepareRenderList();
        }
        finally {
            engine._renderTargetWorkDepth--;
        }
        this._notifyOutsideRenderTargetWork(engine, this.onBeforeBindObservable);
        const eyes = this._getMultiviewEyes();
        if (eyes && this._canRenderEyeLayers(useCameraPostProcess)) {
            engine._renderTargetWorkDepth++;
            try {
                this._renderEyeLayers(eyes, useCameraPostProcess, dumpForDebug);
            }
            finally {
                engine._renderTargetWorkDepth--;
            }
            this._notifyOutsideRenderTargetWork(engine, this.onAfterUnbindObservable);
            if (engine._debugPopGroup) {
                engine._debugPopGroup();
            }
            return;
        }
        if (eyes && this._canRenderEyeTargets(useCameraPostProcess)) {
            engine._renderTargetWorkDepth++;
            try {
                this._renderEyeTargets(eyes, useCameraPostProcess, dumpForDebug);
            }
            finally {
                engine._renderTargetWorkDepth--;
            }
            this._notifyOutsideRenderTargetWork(engine, this.onAfterUnbindObservable);
            if (engine._debugPopGroup) {
                engine._debugPopGroup();
            }
            return;
        }
        const activeCamera = this._objectRenderer.activeCamera;
        engine._renderTargetWorkDepth++;
        try {
            // without eye layers, the texture holds the view of the left eye; the materials stop sampling layers rendered before
            this._disposeEyeLayers();
            this._disposeEyeTargets();
            if (eyes) {
                this._objectRenderer.activeCamera = eyes[0];
            }
            this._objectRenderer.initRender(this.getRenderWidth(), this.getRenderHeight());
            // a fresh render id before each pass: a submesh skips its draw when its render id is the scene's (so that a pass draws it
            // once), and an earlier render, from the scene or by hand, may have drawn it with the current one
            if ((this.is2DArray || this.is3D) && !this.isMulti) {
                for (let layer = 0; layer < this.getRenderLayers(); layer++) {
                    scene.incrementRenderId();
                    this._renderToTarget(0, useCameraPostProcess, dumpForDebug, layer);
                    scene.resetCachedMaterial();
                }
            }
            else if (this.isCube && !this.isMulti) {
                const selectedFace = this._singleCubeFaceIndex;
                const singleFaceMode = !engine.snapshotRendering && Number.isInteger(selectedFace) && selectedFace >= 0 && selectedFace < 6;
                if (singleFaceMode) {
                    const face = selectedFace === 0 ? 0 : selectedFace;
                    scene.incrementRenderId();
                    this._renderToTarget(face, useCameraPostProcess, dumpForDebug, 0, face, true);
                    scene.resetCachedMaterial();
                }
                else {
                    for (let face = 0; face < 6; face++) {
                        scene.incrementRenderId();
                        this._renderToTarget(face, useCameraPostProcess, dumpForDebug, 0, face, false);
                        scene.resetCachedMaterial();
                    }
                }
            }
            else {
                scene.incrementRenderId();
                this._renderToTarget(0, useCameraPostProcess, dumpForDebug);
            }
        }
        finally {
            engine._renderTargetWorkDepth--;
        }
        this._notifyOutsideRenderTargetWork(engine, this.onAfterUnbindObservable);
        this._objectRenderer.finishRender();
        if (eyes) {
            this._objectRenderer.activeCamera = activeCamera;
        }
        if (engine._debugPopGroup) {
            engine._debugPopGroup();
        }
    }
    // The observers of a target run application code: an effect that they request belongs to the ordinary scene, also when this
    // target is itself drawn from the work of another one.
    _notifyOutsideRenderTargetWork(engine, observable) {
        const depth = engine._renderTargetWorkDepth;
        engine._renderTargetWorkDepth = 0;
        try {
            observable.notifyObservers(this);
        }
        finally {
            engine._renderTargetWorkDepth = depth;
        }
    }
    /**
     * Gets the eyes of the scene's camera when it renders both eyes at once (multiview) and this texture renders its view (it has no
     * camera of its own, or holds the view of each eye for the scene's camera). This texture is not a multiview target: it renders the view
     * of each eye, or of the left eye, separately.
     * @returns the cameras of the eyes, or null
     */
    _getMultiviewEyes() {
        const camera = this.getScene()?.activeCamera;
        // a texture holding the view of each eye (_renderEyeTargetsInMultiview) renders the views of the eyes of its own camera too
        if ((this.activeCamera && (this.activeCamera !== camera || !this._renderEyeTargetsInMultiview)) || !camera || this.getViewCount() > 1) {
            return null;
        }
        const output = camera.outputRenderTarget;
        return output && output.getViewCount() > 1 && camera._rigCameras.length > 1 ? camera._rigCameras : null;
    }
    // The post processes of a texture or of a camera render to the texture itself: they have no eye layers.
    _canRenderEyeLayers(useCameraPostProcess) {
        return (this._renderEyeLayersInMultiview &&
            !this.isCube &&
            !this.is2DArray &&
            !this.is3D &&
            !this.isMulti &&
            !this._postProcessManager &&
            !useCameraPostProcess &&
            (!this._eyeLayersAreSampled || this._eyeLayersAreSampled()));
    }
    _renderEyeLayers(eyes, useCameraPostProcess, dumpForDebug) {
        const scene = this.getScene();
        const eyeLayers = this._getEyeLayersRenderTarget(eyes.length);
        const renderTarget = this._renderTarget;
        this._renderingEyeLayers = true;
        try {
            for (let eye = 0; eye < eyes.length; eye++) {
                this._objectRenderer.activeCamera = eyes[eye];
                this._objectRenderer.initRender(this.getRenderWidth(), this.getRenderHeight());
                scene.incrementRenderId();
                this._renderTarget = eyeLayers;
                // each eye is a layer of the same pass
                this._renderToTarget(0, useCameraPostProcess, dumpForDebug, eye, 0);
                this._renderTarget = renderTarget;
                scene.resetCachedMaterial();
                this._objectRenderer.finishRender();
            }
        }
        finally {
            this._renderTarget = renderTarget;
            this._objectRenderer.activeCamera = null;
            this._renderingEyeLayers = false;
        }
        // once for all the layers
        if (eyeLayers.texture?.generateMipMaps) {
            scene.getEngine().generateMipmaps(eyeLayers.texture);
        }
    }
    // A texture rendered by the scene for the views of the camera (with no post-processes of its own): it can hold a view per eye. The
    // WGSL shaders have no multiview: a camera rendering both eyes at once is a WebGL camera.
    _canRenderEyeTargets(useCameraPostProcess) {
        return (this._renderEyeTargetsInMultiview &&
            !this.isCube &&
            !this.is2DArray &&
            !this.is3D &&
            !this._postProcessManager &&
            !useCameraPostProcess &&
            !!this._renderTarget &&
            (!this._eyeTargetsAreUsed || this._eyeTargetsAreUsed()));
    }
    _renderEyeTargets(eyes, useCameraPostProcess, dumpForDebug) {
        const scene = this.getScene();
        const targets = this._getEyeTargets(eyes.length);
        const activeCamera = this._objectRenderer.activeCamera;
        try {
            for (let eye = 0; eye < eyes.length; eye++) {
                this._objectRenderer.activeCamera = eyes[eye];
                this._objectRenderer.initRender(this.getRenderWidth(), this.getRenderHeight());
                scene.incrementRenderId();
                this._setEyeTarget(targets[eye]);
                this._renderToTarget(0, useCameraPostProcess, dumpForDebug);
                scene.resetCachedMaterial();
                this._objectRenderer.finishRender();
            }
        }
        finally {
            this._setEyeTarget(targets[0]);
            this._currentEye = 0;
            this._objectRenderer.activeCamera = activeCamera;
        }
        if (scene._eyeTargetTextures.indexOf(this) === -1) {
            scene._eyeTargetTextures.push(this);
        }
    }
    _getEyeTargets(eyes) {
        const ownTarget = this._renderTarget;
        const current = this._eyeTargets;
        // created again for a texture that was resized or rebuilt, or that has other samples
        if (current && (current.ownTarget !== ownTarget || current.targets.length !== eyes || current.targets[1].samples !== ownTarget.samples)) {
            this._disposeEyeTargets();
        }
        if (!this._eyeTargets) {
            const targets = [ownTarget];
            for (let eye = 1; eye < eyes; eye++) {
                const target = this._createEyeTarget();
                if (ownTarget.samples > 1) {
                    target.setSamples(ownTarget.samples);
                }
                targets.push(target);
            }
            this._eyeTargets = { ownTarget, targets };
        }
        return this._eyeTargets.targets;
    }
    /**
     * Creates a render target like the render target of the texture, for the view of an eye
     * @returns the render target
     */
    _createEyeTarget() {
        // a texture of its own, never an attachment supplied for the texture
        const { colorAttachment: _colorAttachment, ...options } = this._renderTargetOptions;
        const target = this.getScene()
            .getEngine()
            .createRenderTargetTexture({ width: this._renderTarget.width, height: this._renderTarget.height }, { ...options, label: `${this.name} (eye)` });
        const depthStencil = this._renderTarget._depthStencilTexture;
        if (depthStencil) {
            target.createDepthStencilTexture(depthStencil._comparisonFunction, depthStencil.samplingMode !== Constants.TEXTURE_NEAREST_SAMPLINGMODE, this._renderTarget._depthStencilTextureWithStencil, target.samples, depthStencil.format, `${this.name} (eye depth stencil)`);
        }
        return target;
    }
    /**
     * Makes a render target of an eye the render target of the texture
     * @param target the render target of the eye
     */
    _setEyeTarget(target) {
        this._renderTarget = target;
        this._texture = target.texture;
    }
    /**
     * @internal
     * Makes the texture hold the view of an eye, if it holds the views of the eyes (see _renderEyeTargetsInMultiview): the post-processes
     * of an eye sample the texture while it holds the view of the eye. The texture holds the view of the left eye otherwise.
     * @param eye the index of the eye
     */
    _useEyeTarget(eye) {
        const targets = this._eyeTargets?.targets;
        if (!targets || eye === this._currentEye || eye >= targets.length) {
            return;
        }
        this._setEyeTarget(targets[eye]);
        this._currentEye = eye;
    }
    /**
     * @internal
     * Gets the render target holding the view of an eye, if the texture holds the views of the eyes (see _renderEyeTargetsInMultiview)
     * @param eye the index of the eye
     * @returns the render target of the eye, or null
     */
    _getEyeTarget(eye) {
        return this._eyeTargets?.targets[eye] ?? null;
    }
    _disposeEyeTargets() {
        if (!this._eyeTargets) {
            return;
        }
        const { ownTarget, targets } = this._eyeTargets;
        this._eyeTargets = null;
        if (this._currentEye !== 0 && this._renderTarget === targets[this._currentEye]) {
            this._setEyeTarget(ownTarget);
        }
        this._currentEye = 0;
        for (let eye = 1; eye < targets.length; eye++) {
            targets[eye].dispose();
        }
        const scene = this.getScene();
        if (scene) {
            const index = scene._eyeTargetTextures.indexOf(this);
            if (index !== -1) {
                scene._eyeTargetTextures.splice(index, 1);
            }
        }
    }
    _getEyeLayersRenderTarget(layers) {
        const width = this.getRenderWidth();
        const height = this.getRenderHeight();
        // the samples of the texture, which can change after it is created
        const samples = this.samples;
        const current = this._eyeLayers?.renderTarget;
        if (current && (current.width !== width || current.height !== height || current.layers !== layers)) {
            this._disposeEyeLayers();
        }
        if (!this._eyeLayers) {
            // a texture array of its own, never an attachment supplied for the texture
            const { colorAttachment: _colorAttachment, noColorAttachment: _noColorAttachment, ...options } = this._renderTargetOptions;
            const renderTarget = this.getScene()
                .getEngine()
                .createRenderTargetTexture({ width, height, layers }, { ...options, samples, label: `${this.name} (eyes)` });
            const texture = new ThinTexture(renderTarget.texture);
            texture.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
            texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
            this._eyeLayers = { renderTarget, texture };
            this._markMaterialsDirty();
        }
        else if (this._eyeLayers.renderTarget.samples !== samples) {
            this._eyeLayers.renderTarget.setSamples(samples);
        }
        return this._eyeLayers.renderTarget;
    }
    _disposeEyeLayers() {
        if (!this._eyeLayers) {
            return;
        }
        this._eyeLayers.renderTarget.dispose();
        this._eyeLayers = null;
        this._markMaterialsDirty();
    }
    // The materials sampling this texture compile and bind another sampler when the eye layers appear or go, frozen or not
    _markMaterialsDirty() {
        const materials = this.getScene()?.materials;
        if (!materials) {
            return;
        }
        for (const material of materials) {
            if (material.hasTexture(this)) {
                material.markDirty(true);
            }
        }
    }
    _bestReflectionRenderTargetDimension(renderDimension, scale) {
        const minimum = 128;
        const x = renderDimension * scale;
        const curved = NearestPOT(x + (minimum * minimum) / (minimum + x));
        // Ensure we don't exceed the render dimension (while staying POT)
        return Math.min(FloorPOT(renderDimension), curved);
    }
    /**
     * @internal
     * @param faceIndex face index to bind to if this is a cubetexture
     * @param layer defines the index of the texture to bind in the array
     * @param forceFullscreenViewport overrides the target's viewport policy for an explicit bind
     */
    _bindFrameBuffer(faceIndex = 0, layer = 0, forceFullscreenViewport = this.ignoreCameraViewport) {
        const scene = this.getScene();
        if (!scene) {
            return;
        }
        const engine = scene.getEngine();
        if (this._renderTarget) {
            engine.bindFramebuffer(this._renderTarget, this.isCube ? faceIndex : undefined, undefined, undefined, forceFullscreenViewport, 0, layer);
        }
    }
    _unbindFrameBuffer(engine, faceIndex) {
        if (!this._renderTarget) {
            return;
        }
        engine.unBindFramebuffer(this._renderTarget, this.isCube || this._renderingEyeLayers, () => {
            this.onAfterRenderObservable.notifyObservers(faceIndex);
        });
    }
    /**
     * @internal
     */
    _prepareFrame(scene, faceIndex, layer, useCameraPostProcess) {
        if (this._postProcessManager) {
            if (!this._prePassEnabled) {
                if (!this._postProcessManager._prepareFrame(this._texture, this._postProcesses)) {
                    this._bindFrameBuffer(faceIndex, layer);
                }
            }
        }
        else if (!useCameraPostProcess || !scene.postProcessManager._prepareFrame(this._texture)) {
            this._bindFrameBuffer(faceIndex, layer);
        }
    }
    /**
     * Flushes deferred cubemap mipmap regeneration after partial or non-ordered single-face updates
     * on backends without per-face cubemap mipmap generation (e.g. WebGL). No-op when mipmaps are
     * already up to date (such as on WebGPU after per-face mipgen or after face 5 on WebGL), unless
     * `force` is true.
     * @internal
     * @param force When true, regenerates cubemap mipmaps even if no deferred single-face updates are pending
     */
    _flushCubeMipMaps(force = false) {
        if (!force && !this._cubeMipMapsDirty) {
            return;
        }
        const scene = this.getScene();
        if (!scene || !this.isCube || !this._texture || !this._texture.generateMipMaps) {
            this._cubeMipMapsDirty = false;
            return;
        }
        scene.getEngine().generateMipMapsForCubemap(this._texture, true);
        this._cubeMipMapsDirty = false;
    }
    _renderToTarget(faceIndex, useCameraPostProcess, dumpForDebug, layer = 0, passIndex = faceIndex + layer, singleCubeFace = false) {
        const scene = this.getScene();
        if (!scene) {
            return;
        }
        const engine = scene.getEngine();
        this._currentFaceIndex = faceIndex;
        this._currentLayer = layer;
        this._currentUseCameraPostProcess = useCameraPostProcess;
        this._currentDumpForDebug = dumpForDebug;
        // With a prepass that renders this draw, the prepass renderer prepares the post-processes of the camera before the texture draws, with
        // its prepass target as their input: preparing them here too would activate them twice per render, the first time with whatever input
        // they last had. Whether the prepass renders it is known once the clear stage has created its target and updated the prepass (in the
        // first render of the scene, its targets start disabled): until then, the preparation is left to it; the clear stage prepares the
        // texture as without a prepass if it does not. The fast path of snapshot rendering runs none of these stages: prepared here.
        const prePass = scene.prePassRenderer;
        const fastPath = engine.snapshotRendering && engine.snapshotRenderingMode === Constants.SNAPSHOTRENDERING_FAST;
        this._prePassPreparesFrame = !!prePass && !!this.useCameraPostProcesses && !this._postProcessManager && !this._disableEngineStages && !this.noPrePassRenderer && !fastPath;
        if (!this._prePassPreparesFrame) {
            // (drawn without its prepass, into the input of the first post-process of the camera: its own, not a prepass target linked to it)
            if (useCameraPostProcess && !this._postProcessManager && !fastPath) {
                prePass?._unlinkCameraInput();
            }
            this._prepareFrame(scene, faceIndex, layer, useCameraPostProcess);
        }
        this._objectRenderer.render(passIndex, true); // only faceIndex or layer (if any) will be different from 0 (we don't support array of cubes), so it's safe to add them to get the pass index
        this._unbindFrameBuffer(engine, faceIndex);
        if (this._texture && this.isCube) {
            if (singleCubeFace) {
                if (this._texture.generateMipMaps) {
                    if (engine._generateCubeFaceMipmaps(this._texture, faceIndex)) {
                        this._cubeMipMapsDirty = false;
                    }
                    else if (faceIndex === 5) {
                        engine.generateMipMapsForCubemap(this._texture, true);
                        this._cubeMipMapsDirty = false;
                    }
                    else {
                        this._cubeMipMapsDirty = true;
                    }
                }
            }
            else if (faceIndex === 5) {
                engine.generateMipMapsForCubemap(this._texture, true);
                this._cubeMipMapsDirty = false;
            }
        }
    }
    /**
     * Overrides the default sort function applied in the rendering group to prepare the meshes.
     * This allowed control for front to back rendering or reversely depending of the special needs.
     *
     * @param renderingGroupId The rendering group id corresponding to its index
     * @param opaqueSortCompareFn The opaque queue comparison function use to sort.
     * @param alphaTestSortCompareFn The alpha test queue comparison function use to sort.
     * @param transparentSortCompareFn The transparent queue comparison function use to sort.
     */
    setRenderingOrder(renderingGroupId, opaqueSortCompareFn = null, alphaTestSortCompareFn = null, transparentSortCompareFn = null) {
        this._objectRenderer.setRenderingOrder(renderingGroupId, opaqueSortCompareFn, alphaTestSortCompareFn, transparentSortCompareFn);
    }
    /**
     * Specifies whether or not the stencil and depth buffer are cleared between two rendering groups.
     *
     * @param renderingGroupId The rendering group id corresponding to its index
     * @param autoClearDepthStencil Automatically clears depth and stencil between groups if true.
     */
    setRenderingAutoClearDepthStencil(renderingGroupId, autoClearDepthStencil) {
        this._objectRenderer.setRenderingAutoClearDepthStencil(renderingGroupId, autoClearDepthStencil);
    }
    /**
     * Clones the texture.
     * @returns the cloned texture
     */
    clone() {
        const textureSize = this.getSize();
        const newTexture = new RenderTargetTexture(this.name, textureSize, this.getScene(), this._renderTargetOptions.generateMipMaps, this._doNotChangeAspectRatio, this._renderTargetOptions.type, this.isCube, this._renderTargetOptions.samplingMode, this._renderTargetOptions.generateDepthBuffer, this._renderTargetOptions.generateStencilBuffer, undefined, this._renderTargetOptions.format, undefined, this._renderTargetOptions.samples);
        // Base texture
        newTexture.hasAlpha = this.hasAlpha;
        newTexture.level = this.level;
        // RenderTarget Texture
        newTexture.coordinatesMode = this.coordinatesMode;
        if (this.renderList) {
            newTexture.renderList = this.renderList.slice(0);
        }
        return newTexture;
    }
    /**
     * Serialize the texture to a JSON representation we can easily use in the respective Parse function.
     * @returns The JSON representation of the texture
     */
    serialize() {
        if (!this.name) {
            return null;
        }
        const serializationObject = super.serialize();
        serializationObject.renderTargetSize = this.getRenderSize();
        serializationObject.renderList = [];
        if (this.renderList) {
            for (let index = 0; index < this.renderList.length; index++) {
                serializationObject.renderList.push(this.renderList[index].id);
            }
        }
        return serializationObject;
    }
    /**
     *  This will remove the attached framebuffer objects. The texture will not be able to be used as render target anymore
     */
    disposeFramebufferObjects() {
        this._renderTarget?.dispose(true);
    }
    /**
     * Release and destroy the underlying lower level texture aka internalTexture.
     */
    releaseInternalTexture() {
        this._renderTarget?.releaseTextures();
        this._texture = null;
    }
    /**
     * Dispose the texture and release its associated resources.
     */
    dispose() {
        this._cubeMipMapsDirty = false;
        this.onResizeObservable.clear();
        this.onClearObservable.clear();
        this.onAfterUnbindObservable.clear();
        this.onBeforeBindObservable.clear();
        if (this._postProcessManager) {
            this._postProcessManager.dispose();
            this._postProcessManager = null;
        }
        if (this._prePassRenderTarget) {
            this._prePassRenderTarget.dispose();
        }
        this._objectRenderer.onBeforeRenderingManagerRenderObservable.remove(this._onBeforeRenderingManagerRenderObserver);
        this._objectRenderer.onAfterRenderingManagerRenderObservable.remove(this._onAfterRenderingManagerRenderObserver);
        this._objectRenderer.onFastPathRenderObservable.remove(this._onFastPathRenderObserver);
        if (!this._dontDisposeObjectRenderer) {
            this._objectRenderer.dispose();
        }
        this.clearPostProcesses(true);
        if (this._resizeObserver) {
            this.getScene().getEngine().onResizeObservable.remove(this._resizeObserver);
            this._resizeObserver = null;
        }
        // Remove from custom render targets
        const scene = this.getScene();
        if (!scene) {
            return;
        }
        let index = scene.customRenderTargets.indexOf(this);
        if (index >= 0) {
            scene.customRenderTargets.splice(index, 1);
        }
        for (const camera of scene.cameras) {
            index = camera.customRenderTargets.indexOf(this);
            if (index >= 0) {
                camera.customRenderTargets.splice(index, 1);
            }
        }
        this._disposeEyeTargets();
        this._renderTarget?.dispose();
        this._renderTarget = null;
        this._texture = null;
        this._disposeEyeLayers();
        super.dispose();
    }
    /** @internal */
    _rebuild() {
        this._objectRenderer._rebuild();
        // created again by the next multiview render
        this._disposeEyeLayers();
        this._disposeEyeTargets();
        if (this._postProcessManager) {
            this._postProcessManager._rebuild();
        }
    }
    /**
     * Clear the info related to rendering groups preventing retention point in material dispose.
     */
    freeRenderingGroups() {
        this._objectRenderer.freeRenderingGroups();
    }
    /**
     * Gets the number of views the corresponding to the texture (eg. a MultiviewRenderTarget will have > 1)
     * @returns the view count
     */
    getViewCount() {
        return 1;
    }
}
/**
 * The texture will only be rendered once which can be useful to improve performance if everything in your render is static for instance.
 */
RenderTargetTexture.REFRESHRATE_RENDER_ONCE = ObjectRenderer.REFRESHRATE_RENDER_ONCE;
/**
 * The texture will be rendered every frame and is recommended for dynamic contents.
 */
RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME = ObjectRenderer.REFRESHRATE_RENDER_ONEVERYFRAME;
/**
 * The texture will be rendered every 2 frames which could be enough if your dynamic objects are not
 * the central point of your effect and can save a lot of performances.
 */
RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES = ObjectRenderer.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
let _Registered = false;
/**
 * Register side effects for renderTargetTexture.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterRenderTargetTexture() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    // Depth-stencil render targets (shadow maps, RTT depth, etc.) call
    // AbstractEngine.createDepthStencilTexture, which is only installed by the
    // abstractEngine.texture registration. This module imports the pure engine
    // (side-effect free), so pull the registration in here to guarantee the method
    // exists whenever a render target texture is used.
    RegisterAbstractEngineTexture();
    /**
     * Sets a depth stencil texture from a render target on the engine to be used in the shader.
     * @param channel Name of the sampler variable.
     * @param texture Texture to set.
     */
    Effect.prototype.setDepthStencilTexture = function (channel, texture) {
        this._engine.setDepthStencilTexture(this._samplers[channel], this._uniforms[channel], texture, channel);
    };
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Texture._CreateRenderTargetTexture = (name, renderTargetSize, scene, generateMipMaps, creationFlags) => {
        return new RenderTargetTexture(name, renderTargetSize, scene, generateMipMaps);
    };
}
// #region GENERATED_SIDE_EFFECT_STUBS — do not edit, regenerate with `npm run generate:side-effect-stubs`
import { _MissingSideEffectProperty } from "../../Misc/devTools";
if (!Object.getOwnPropertyDescriptor(RenderTargetTexture.prototype, "noPrePassRenderer")) {
    Object.defineProperty(RenderTargetTexture.prototype, "noPrePassRenderer", _MissingSideEffectProperty("RenderTargetTexture", "noPrePassRenderer"));
}
// #endregion GENERATED_SIDE_EFFECT_STUBS
