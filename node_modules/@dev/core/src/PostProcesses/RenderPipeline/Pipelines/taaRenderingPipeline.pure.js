/** This file must only contain pure code and pure imports */
import { __esDecorate, __runInitializers } from "tslib";
import { serialize } from "../../../Misc/decorators";
import { SerializationHelper } from "../../../Misc/decorators.serialization";
import { PostProcess } from "../../postProcess.pure";
import { PostProcessRenderPipeline } from "../postProcessRenderPipeline";
import { PostProcessRenderEffect } from "../postProcessRenderEffect";
import { Constants } from "../../../Engines/constants";
import { PassPostProcess } from "core/PostProcesses/passPostProcess.pure";
import { ThinTAAPostProcess } from "core/PostProcesses/thinTAAPostProcess";
import { Logger } from "core/Misc/logger";
import { RegisterClass } from "../../../Misc/typeStore";
import { RegisterPrePassRendererSceneComponent } from "../../../Rendering/prePassRendererSceneComponent.pure";
import { PrePassRenderer } from "../../../Rendering/prePassRenderer.pure";
class TAAEffectConfiguration {
    constructor() {
        this.name = "taa";
        this.enabled = true;
        this.texturesRequired = [Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE];
    }
}
/**
 * Simple implementation of Temporal Anti-Aliasing (TAA).
 * This can be used to improve image quality for still pictures (screenshots for e.g.).
 * Note that TAA post-process must be the first in the camera, so TAARenderingPipeline must be created before any other pipeline/post-processing.
 */
let TAARenderingPipeline = (() => {
    var _a;
    let _classSuper = PostProcessRenderPipeline;
    let _instanceExtraInitializers = [];
    let _set_samples_decorators;
    let __msaaSamples_decorators;
    let __msaaSamples_initializers = [];
    let __msaaSamples_extraInitializers = [];
    let _get_factor_decorators;
    let _get_disableOnCameraMove_decorators;
    let _get_reprojectHistory_decorators;
    let _get_clampHistory_decorators;
    let __isEnabled_decorators;
    let __isEnabled_initializers = [];
    let __isEnabled_extraInitializers = [];
    return _a = class TAARenderingPipeline extends _classSuper {
            /**
             * Number of accumulated samples (default: 16)
             */
            set samples(samples) {
                this._taaThinPostProcess.samples = samples;
            }
            get samples() {
                return this._taaThinPostProcess.samples;
            }
            /**
             * MSAA samples (default: 1)
             */
            set msaaSamples(samples) {
                if (this._msaaSamples === samples) {
                    return;
                }
                this._msaaSamples = samples;
                if (this._taaPostProcess) {
                    this._taaPostProcess.samples = samples;
                }
            }
            get msaaSamples() {
                return this._msaaSamples;
            }
            /**
             * The factor used to blend the history frame with current frame (default: 0.05)
             */
            get factor() {
                return this._taaThinPostProcess.factor;
            }
            set factor(value) {
                this._taaThinPostProcess.factor = value;
            }
            /**
             * Disable TAA on camera move (default: true).
             * You generally want to keep this enabled, otherwise you will get a ghost effect when the camera moves (but if it's what you want, go for it!)
             */
            get disableOnCameraMove() {
                return this._taaThinPostProcess.disableOnCameraMove;
            }
            set disableOnCameraMove(value) {
                this._taaThinPostProcess.disableOnCameraMove = value;
            }
            /**
             * Enables reprojecting the history texture with a per-pixel velocity.
             */
            get reprojectHistory() {
                return this._taaThinPostProcess.reprojectHistory;
            }
            set reprojectHistory(reproject) {
                if (this.reprojectHistory === reproject) {
                    return;
                }
                this._updateReprojection(reproject);
            }
            /**
             * Clamps the history pixel to the min and max of the 3x3 pixels surrounding the target pixel.
             * This can help further reduce ghosting and artifacts.
             */
            get clampHistory() {
                return this._taaThinPostProcess.clampHistory;
            }
            set clampHistory(history) {
                this._taaThinPostProcess.clampHistory = history;
            }
            /**
             * Gets or sets a boolean indicating if the render pipeline is enabled (default: true).
             */
            get isEnabled() {
                return this._isEnabled;
            }
            set isEnabled(value) {
                if (this._isEnabled === value) {
                    return;
                }
                this._isEnabled = value;
                this._taaThinPostProcess.disabled = !value;
                if (!value) {
                    // the cameras are no longer jittered: a frozen projection (the eyes of an XR camera) would keep the jitter
                    this._restoreProjections();
                    if (this._cameras !== null) {
                        // the pipeline still lists its cameras, and attaches them again when it is enabled: they keep their histories
                        this._detachCamerasToAttachAgain();
                        this._cameras = this._camerasToBeAttached.slice();
                        // a camera attached with the pipeline manager only is not attached again: its history is released now
                        this._disposeUnlistedHistories();
                    }
                }
                else if (value) {
                    if (!this._isDirty) {
                        if (this._cameras !== null) {
                            this._taaThinPostProcess._reset();
                            this._scene.postProcessRenderPipelineManager.attachCamerasToRenderPipeline(this._name, this._cameras);
                        }
                    }
                    else {
                        this._buildPipeline();
                    }
                }
            }
            /**
             * Gets active scene
             */
            get scene() {
                return this._scene;
            }
            /**
             * Returns true if TAA is supported by the running hardware
             */
            get isSupported() {
                const caps = this._scene.getEngine().getCaps();
                return caps.texelFetch;
            }
            /**
             * Constructor of the TAA rendering pipeline
             * @param name The rendering pipeline name
             * @param scene The scene linked to this pipeline
             * @param cameras The array of cameras that the rendering pipeline will be attached to (default: scene.cameras)
             * @param textureType The type of texture where the scene will be rendered (default: Constants.TEXTURETYPE_UNSIGNED_BYTE)
             */
            constructor(name, scene, cameras, textureType = Constants.TEXTURETYPE_UNSIGNED_BYTE) {
                RegisterPrePassRendererSceneComponent(PrePassRenderer);
                const engine = scene.getEngine();
                super(engine, name);
                /**
                 * The TAA PostProcess effect id in the pipeline
                 */
                this.TAARenderEffect = (__runInitializers(this, _instanceExtraInitializers), "TAARenderEffect");
                /**
                 * The pass PostProcess effect id in the pipeline
                 */
                this.TAAPassEffect = "TAAPassEffect";
                this._msaaSamples = __runInitializers(this, __msaaSamples_initializers, 1);
                this._isEnabled = (__runInitializers(this, __msaaSamples_extraInitializers), __runInitializers(this, __isEnabled_initializers, true));
                this._scene = __runInitializers(this, __isEnabled_extraInitializers);
                this._isDirty = false;
                this._camerasToBeAttached = [];
                /** each camera accumulates in its own history, sized for its own output: cameras with different output sizes do not reallocate it */
                this._histories = new Map();
                /** the history of the camera being rendered */
                this._history = null;
                /** the cameras being detached keep their histories: they are attached again (see _detachCamerasToAttachAgain), or dispose() releases every history */
                this._detachKeepsHistories = false;
                this._beforeCameraRenderObserver = null;
                this._cameras = cameras || scene.cameras;
                this._cameras = this._cameras.slice();
                this._camerasToBeAttached = this._cameras.slice();
                this._scene = scene;
                this._textureType = textureType;
                this._taaThinPostProcess = new ThinTAAPostProcess("TAA", this._scene);
                if (this.isSupported) {
                    // the history of each camera is created at its first activation, at the size of its TAA texture
                    this._taaThinPostProcess.textureWidth = engine.getRenderWidth();
                    this._taaThinPostProcess.textureHeight = engine.getRenderHeight();
                    scene.postProcessRenderPipelineManager.addPipeline(this);
                    this._buildPipeline();
                    // A camera rendering both eyes at once (multiview) draws them before the post-processes of each eye run: the eyes are jittered
                    // before the draw, as a camera rendering a single view is jittered when its post-processes start (the post-processes of each
                    // eye then keep the jitter of the frame)
                    this._beforeCameraRenderObserver = scene.onBeforeCameraRenderObservable.add((camera) => this._jitterEyesOfMultiviewCamera(camera));
                }
            }
            _jitterEyesOfMultiviewCamera(camera) {
                const taaPostProcess = this._taaPostProcess;
                // (only when the post-processes of the eyes run in this frame: until then, the eyes render without them, and without jitter)
                if (!camera._renderingMultiview ||
                    !taaPostProcess ||
                    !this._scene.postProcessesEnabled ||
                    camera._postProcesses.indexOf(taaPostProcess) === -1 ||
                    !camera._multiviewPostProcessing?.isRenderingScene) {
                    return;
                }
                for (const eye of camera._rigCameras) {
                    this._taaThinPostProcess.camera = eye;
                    // the jitter spans the pixels of the history of the eye (the size its post-processes run at), once it has one
                    const history = this._histories.get(eye);
                    if (history) {
                        this._taaThinPostProcess._setCameraTextureSize(history.ping.width, history.ping.height);
                    }
                    this._taaThinPostProcess._updateJitter();
                }
                if (!this.reprojectHistory) {
                    // the matrices of the eyes, with the jitter
                    this._scene.updateTransformMatrix();
                }
            }
            /**
             * Get the class name
             * @returns "TAARenderingPipeline"
             */
            getClassName() {
                return "TAARenderingPipeline";
            }
            /**
             * Adds a camera to the pipeline
             * @param camera the camera to be added
             */
            addCamera(camera) {
                this._camerasToBeAttached.push(camera);
                this._buildPipeline();
            }
            /**
             * Removes a camera from the pipeline
             * @param camera the camera to remove
             */
            removeCamera(camera) {
                const index = this._camerasToBeAttached.indexOf(camera);
                this._camerasToBeAttached.splice(index, 1);
                // a disabled pipeline does not rebuild before it is enabled again: the history is released now
                this._disposeUnlistedHistories();
                this._buildPipeline();
            }
            /**
             * @internal
             */
            _detachCameras(cameras) {
                if (!this._detachKeepsHistories) {
                    // detached for good (scene.postProcessRenderPipelineManager.detachCamerasFromRenderPipeline)
                    this._disposeHistoriesOf(cameras || this._cameras);
                }
                super._detachCameras(cameras);
            }
            /** @internal */
            _rebuild() {
                // the context was restored: the textures of the histories were created again, and hold no frame
                this._taaThinPostProcess._reset();
                super._rebuild();
            }
            /**
             * Removes the internal pipeline assets and detaches the pipeline from the scene cameras
             */
            dispose() {
                this._scene.onBeforeCameraRenderObservable.remove(this._beforeCameraRenderObserver);
                this._beforeCameraRenderObserver = null;
                this._disposePostProcesses();
                // every history is released below, in one sweep: the detach does not look for the ones of each camera first
                this._detachKeepsHistories = true;
                try {
                    this._scene.postProcessRenderPipelineManager.detachCamerasFromRenderPipeline(this._name, this._cameras);
                }
                finally {
                    this._detachKeepsHistories = false;
                }
                this._scene.postProcessRenderPipelineManager.removePipeline(this._name);
                for (const camera of Array.from(this._histories.keys())) {
                    this._disposeHistory(camera);
                }
                // The thin post-process is the pipeline's for its whole life: a rebuild creates the post-processes again around it (they do not
                // dispose it), and it goes with the pipeline. It listens to the engine, which would hold it, and its scene, after the pipeline.
                this._taaThinPostProcess.dispose();
                super.dispose();
            }
            _createHistoryTexture(width, height) {
                return this._scene
                    .getEngine()
                    .createRenderTargetTexture({ width, height }, { generateMipMaps: false, generateDepthBuffer: false, type: Constants.TEXTURETYPE_HALF_FLOAT, samplingMode: Constants.TEXTURE_LINEAR_LINEAR });
            }
            /**
             * Gets the history of the camera the TAA was just switched to, (re)creating its textures if it has none or if its TAA texture changed size.
             * New textures hold no frame of the camera, whatever its accumulation state says (the state outlives the history of a camera that is
             * detached, then attached again): the accumulation restarts in the same step, so that a resolve never blends textures that were not written
             * @param camera the camera being rendered
             * @param width the width of its TAA texture
             * @param height the height of its TAA texture
             * @returns the history of the camera
             */
            _getHistory(camera, width, height) {
                let history = this._histories.get(camera);
                if (!history) {
                    if (camera && camera.rigParent) {
                        // the rig renders its eyes instead of its own single view, whose history would be stale when it renders it again
                        this._disposeHistory(camera.rigParent);
                    }
                    history = {
                        ping: this._createHistoryTexture(width, height),
                        pong: this._createHistoryTexture(width, height),
                        pingpong: 0,
                        onCameraDisposeObserver: camera ? camera.onDisposeObservable.add(() => this._disposeHistory(camera)) : null,
                    };
                    this._histories.set(camera, history);
                }
                else if (history.ping.width !== width || history.ping.height !== height) {
                    history.ping.dispose();
                    history.pong.dispose();
                    history.ping = this._createHistoryTexture(width, height);
                    history.pong = this._createHistoryTexture(width, height);
                }
                else {
                    return history;
                }
                this._taaThinPostProcess._restartAccumulation();
                return history;
            }
            _disposeHistory(camera) {
                const history = this._histories.get(camera);
                if (!history) {
                    return;
                }
                this._histories.delete(camera);
                camera?.onDisposeObservable.remove(history.onCameraDisposeObserver);
                history.ping.dispose();
                history.pong.dispose();
                if (this._history === history) {
                    this._history = null;
                }
            }
            /**
             * Releases the histories of cameras, and the ones of their eyes, in one sweep of the histories
             * @param cameras the camera, or the cameras, the pipeline no longer renders
             */
            _disposeHistoriesOf(cameras) {
                if (this._histories.size === 0) {
                    return;
                }
                const detached = Array.isArray(cameras) ? new Set(cameras) : null;
                for (const key of Array.from(this._histories.keys())) {
                    if (!key) {
                        continue;
                    }
                    const rigParent = key.rigParent;
                    if (detached ? detached.has(key) || (rigParent !== undefined && detached.has(rigParent)) : key === cameras || rigParent === cameras) {
                        this._disposeHistory(key);
                    }
                }
            }
            /** Releases the histories of the cameras (and of their eyes) the pipeline no longer lists */
            _disposeUnlistedHistories() {
                const retained = new Set(this._camerasToBeAttached);
                for (const camera of Array.from(this._histories.keys())) {
                    if (!camera || (!retained.has(camera) && (!camera.rigParent || !retained.has(camera.rigParent)))) {
                        this._disposeHistory(camera);
                    }
                }
            }
            /**
             * Detaches the cameras to attach them again: to rebuild the effects, or until the pipeline is enabled again. Unlike the cameras
             * detached for good (see _detachCameras), they keep their histories
             */
            _detachCamerasToAttachAgain() {
                this._detachKeepsHistories = true;
                try {
                    this._scene.postProcessRenderPipelineManager.detachCamerasFromRenderPipeline(this._name, this._cameras);
                }
                finally {
                    this._detachKeepsHistories = false;
                }
            }
            _updateReprojection(reproject) {
                if (reproject) {
                    if (!this._scene.enablePrePassRenderer()) {
                        Logger.Warn("TAA reprojection requires PrePass which is not supported");
                        return;
                    }
                }
                this._taaThinPostProcess.reprojectHistory = reproject;
                this._buildPipeline();
            }
            _buildPipeline() {
                if (!this.isSupported) {
                    return;
                }
                if (!this._isEnabled) {
                    this._isDirty = true;
                    return;
                }
                this._isDirty = false;
                const engine = this._scene.getEngine();
                this._disposePostProcesses();
                if (this._cameras !== null) {
                    this._detachCamerasToAttachAgain();
                    // get back cameras to be used to reattach pipeline
                    this._cameras = this._camerasToBeAttached.slice();
                }
                this._disposeUnlistedHistories();
                this._reset();
                this._createTAAPostProcess();
                this.addEffect(new PostProcessRenderEffect(engine, this.TAARenderEffect, () => {
                    return this._taaPostProcess;
                }, true));
                this._createPassPostProcess();
                this.addEffect(new PostProcessRenderEffect(engine, this.TAAPassEffect, () => {
                    return this._passPostProcess;
                }, true));
                if (this._cameras !== null) {
                    this._scene.postProcessRenderPipelineManager.attachCamerasToRenderPipeline(this._name, this._cameras);
                }
            }
            _disposePostProcesses() {
                for (let i = 0; i < this._cameras.length; i++) {
                    const camera = this._cameras[i];
                    this._taaPostProcess?.dispose(camera);
                    this._passPostProcess?.dispose(camera);
                }
                this._restoreProjections();
                this._taaPostProcess = null;
                this._passPostProcess = null;
            }
            // Recomputes the projection matrices of the cameras, without the jitter (the rig cameras of a camera render its views with their own
            // projections). A frozen projection (the eyes of an XR camera) is not recomputed: it gets its terms without the jitter back.
            _restoreProjections() {
                for (const camera of this._cameras) {
                    camera.getProjectionMatrix(true);
                    this._taaThinPostProcess._restoreProjection(camera);
                    for (const rigCamera of camera._rigCameras) {
                        rigCamera.getProjectionMatrix(true);
                        this._taaThinPostProcess._restoreProjection(rigCamera);
                    }
                }
            }
            _createTAAPostProcess() {
                this._taaPostProcess = new PostProcess("TAA", "taa", {
                    uniforms: ["factor"],
                    samplers: ["historySampler"],
                    size: 1.0,
                    engine: this._scene.getEngine(),
                    textureType: this._textureType,
                    effectWrapper: this._taaThinPostProcess,
                });
                if (this.reprojectHistory) {
                    this._taaPostProcess._prePassEffectConfiguration = new TAAEffectConfiguration();
                }
                // Each camera has its own history, recreated when the size of the post process changes for that camera: cameras rendering the scene
                // at different sizes keep theirs, but a render target texture rendering the post-processes of its camera needs the size of the canvas
                this._taaPostProcess._prePassSizedState = "perCamera";
                this._taaPostProcess.samples = this._msaaSamples;
                this._taaPostProcess.onActivateObservable.add(() => {
                    const camera = this._scene.activeCamera;
                    this._taaThinPostProcess.camera = camera;
                    // the TAA texture of this camera is bound: its history has the same size
                    const engine = this._scene.getEngine();
                    const width = engine.getRenderWidth();
                    const height = engine.getRenderHeight();
                    const history = this._getHistory(camera, width, height);
                    this._history = history;
                    this._taaThinPostProcess.textureWidth = width;
                    this._taaThinPostProcess.textureHeight = height;
                    this._taaThinPostProcess._updateJitter();
                    if (!this.reprojectHistory) {
                        this._scene.updateTransformMatrix(); // make sure the scene ubo is updated with the updated matrices
                    }
                    if (this._passPostProcess) {
                        this._passPostProcess.inputTexture = history.pingpong ? history.ping : history.pong;
                    }
                    history.pingpong = history.pingpong ^ 1;
                });
                this._taaPostProcess.onApplyObservable.add((effect) => {
                    const history = this._history;
                    if (history) {
                        effect._bindTexture("historySampler", history.pingpong ? history.ping.texture : history.pong.texture);
                    }
                    const prePassRenderer = this._scene.prePassRenderer;
                    if (this.reprojectHistory && prePassRenderer) {
                        const renderTarget = prePassRenderer.getRenderTarget();
                        const velocityIndex = prePassRenderer.getIndex(Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE);
                        effect.setTexture("velocitySampler", renderTarget.textures[velocityIndex]);
                    }
                });
            }
            _createPassPostProcess() {
                const engine = this._scene.getEngine();
                this._passPostProcess = new PassPostProcess("TAAPass", 1, null, Constants.TEXTURE_NEAREST_NEAREST, engine);
                // the TAA post-process gives it the history of each camera when it activates
                if (this._history) {
                    this._passPostProcess.inputTexture = this._history.ping;
                }
                this._passPostProcess.autoClear = false;
            }
            /**
             * Serializes the rendering pipeline (Used when exporting)
             * @returns the serialized object
             */
            serialize() {
                const serializationObject = SerializationHelper.Serialize(this);
                serializationObject.customType = "TAARenderingPipeline";
                return serializationObject;
            }
        },
        (() => {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _set_samples_decorators = [serialize("samples")];
            __msaaSamples_decorators = [serialize("msaaSamples")];
            _get_factor_decorators = [serialize()];
            _get_disableOnCameraMove_decorators = [serialize()];
            _get_reprojectHistory_decorators = [serialize()];
            _get_clampHistory_decorators = [serialize()];
            __isEnabled_decorators = [serialize("isEnabled")];
            __esDecorate(_a, null, _set_samples_decorators, { kind: "setter", name: "samples", static: false, private: false, access: { has: obj => "samples" in obj, set: (obj, value) => { obj.samples = value; } }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(_a, null, _get_factor_decorators, { kind: "getter", name: "factor", static: false, private: false, access: { has: obj => "factor" in obj, get: obj => obj.factor }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(_a, null, _get_disableOnCameraMove_decorators, { kind: "getter", name: "disableOnCameraMove", static: false, private: false, access: { has: obj => "disableOnCameraMove" in obj, get: obj => obj.disableOnCameraMove }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(_a, null, _get_reprojectHistory_decorators, { kind: "getter", name: "reprojectHistory", static: false, private: false, access: { has: obj => "reprojectHistory" in obj, get: obj => obj.reprojectHistory }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(_a, null, _get_clampHistory_decorators, { kind: "getter", name: "clampHistory", static: false, private: false, access: { has: obj => "clampHistory" in obj, get: obj => obj.clampHistory }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(null, null, __msaaSamples_decorators, { kind: "field", name: "_msaaSamples", static: false, private: false, access: { has: obj => "_msaaSamples" in obj, get: obj => obj._msaaSamples, set: (obj, value) => { obj._msaaSamples = value; } }, metadata: _metadata }, __msaaSamples_initializers, __msaaSamples_extraInitializers);
            __esDecorate(null, null, __isEnabled_decorators, { kind: "field", name: "_isEnabled", static: false, private: false, access: { has: obj => "_isEnabled" in obj, get: obj => obj._isEnabled, set: (obj, value) => { obj._isEnabled = value; } }, metadata: _metadata }, __isEnabled_initializers, __isEnabled_extraInitializers);
            if (_metadata) Object.defineProperty(_a, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        })(),
        _a;
})();
export { TAARenderingPipeline };
let _Registered = false;
/**
 * Parse the serialized pipeline
 * @param source Source pipeline.
 * @param scene The scene to load the pipeline to.
 * @param rootUrl The URL of the serialized pipeline.
 * @returns An instantiated pipeline from the serialized object.
 */
export function TAARenderingPipelineParse(source, scene, rootUrl) {
    return SerializationHelper.Parse(() => new TAARenderingPipeline(source._name, scene, source._ratio), source, scene, rootUrl);
}
/**
 * Register side effects for taaRenderingPipeline.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterTaaRenderingPipeline() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    TAARenderingPipeline.Parse = TAARenderingPipelineParse;
    RegisterClass("BABYLON.TAARenderingPipeline", TAARenderingPipeline);
}
