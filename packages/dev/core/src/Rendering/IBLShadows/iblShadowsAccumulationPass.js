import { Constants } from "../../Engines/constants";
import { Vector4 } from "../../Maths/math.vector.pure";
import { PostProcess } from "../../PostProcesses/postProcess.pure";
import { GeometryBufferRenderer } from "../../Rendering/geometryBufferRenderer.pure";
import { ProceduralTexture } from "core/Materials/Textures/Procedurals/proceduralTexture.pure";
import { Observable } from "../../Misc/observable";
/**
 * This should not be instantiated directly, as it is part of a scene component
 * @internal
 */
export class _IblShadowsAccumulationPass {
    /**
     * Is the effect enabled
     */
    get enabled() {
        return this._enabled;
    }
    set enabled(value) {
        this._enabled = value;
        // _render() already gates on `enabled` for _outputTexture, but _oldAccumulationCopy and
        // _oldPositionCopy have refreshRate = 1 and are rendered by Babylon's generic per-frame
        // ProceduralTexture refresh loop, entirely independent of `enabled` / `_render()`. Without
        // disabling them directly here, they keep rendering (and paying a real per-frame texture-view
        // creation cost) every frame forever, even when the whole pass — and the rest of the IBL
        // shadows pipeline — has been toggled off (e.g. no shadow casters or receivers in the scene).
        if (this._outputTexture) {
            this._outputTexture.isEnabled = value;
        }
        if (this._oldAccumulationCopy) {
            this._oldAccumulationCopy.isEnabled = value;
        }
        if (this._oldPositionCopy) {
            this._oldPositionCopy.isEnabled = value;
        }
        for (const history of this._histories?.values() ?? []) {
            history.accumulation.isEnabled = value;
            history.position.isEnabled = value;
        }
    }
    /**
     * Returns the output texture of the pass.
     * @returns The output texture.
     */
    getOutputTexture() {
        return this._outputTexture;
    }
    /**
     * Gets the debug pass post process
     * @returns The post process
     */
    getDebugPassPP() {
        if (!this._debugPassPP) {
            this._createDebugPass();
        }
        return this._debugPassPP;
    }
    /**
     * Gets the name of the debug pass
     * @returns The name of the debug pass
     */
    get debugPassName() {
        return this._debugPassName;
    }
    /**
     * A value that controls how much of the previous frame's accumulation to keep.
     * The higher the value, the faster the shadows accumulate but the more potential ghosting you'll see.
     */
    get remanence() {
        return this._remanence;
    }
    /**
     * A value that controls how much of the previous frame's accumulation to keep.
     * The higher the value, the faster the shadows accumulate but the more potential ghosting you'll see.
     */
    set remanence(value) {
        this._remanence = value;
    }
    /**
     * Reset the accumulation.
     */
    get reset() {
        return this._reset;
    }
    /**
     * Reset the accumulation.
     */
    set reset(value) {
        this._reset = value;
        if (value) {
            // each history (camera) applies the reset at its next accumulation
            this._resetId++;
        }
    }
    /**
     * Tell the pass that the camera is moving. This will cause the accumulation
     * rate to change.
     */
    set isMoving(value) {
        this._isMoving = value;
        if (value) {
            // each history (camera) applies the movement at its next accumulation
            this._movingId++;
        }
    }
    /**
     * Sets params that control the position and scaling of the debug display on the screen.
     * @param x Screen X offset of the debug display (0-1)
     * @param y Screen Y offset of the debug display (0-1)
     * @param widthScale X scale of the debug display (0-1)
     * @param heightScale Y scale of the debug display (0-1)
     */
    setDebugDisplayParams(x, y, widthScale, heightScale) {
        this._debugSizeParams.set(x, y, widthScale, heightScale);
    }
    /**
     * Creates the debug post process effect for this pass
     */
    _createDebugPass() {
        if (!this._debugPassPP) {
            const isWebGPU = this._engine.isWebGPU;
            const debugOptions = {
                width: this._engine.getRenderWidth(),
                height: this._engine.getRenderHeight(),
                textureFormat: Constants.TEXTUREFORMAT_RGBA,
                textureType: Constants.TEXTURETYPE_UNSIGNED_BYTE,
                samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
                uniforms: ["sizeParams"],
                samplers: ["debugSampler"],
                engine: this._engine,
                reusable: false,
                shaderLanguage: isWebGPU ? 1 /* ShaderLanguage.WGSL */ : 0 /* ShaderLanguage.GLSL */,
                extraInitializations: (useWebGPU, list) => {
                    if (useWebGPU) {
                        list.push(import("../../ShadersWGSL/iblShadowDebug.fragment"));
                    }
                    else {
                        list.push(import("../../Shaders/iblShadowDebug.fragment"));
                    }
                },
            };
            this._debugPassPP = new PostProcess(this.debugPassName, "iblShadowDebug", debugOptions);
            this._debugPassPP.autoClear = false;
            this._debugPassPP.onApplyObservable.add((effect) => {
                // update the caustic texture with what we just rendered.
                effect.setTexture("debugSampler", this._outputTexture);
                effect.setVector4("sizeParams", this._debugSizeParams);
            });
        }
    }
    /**
     * Instantiates the accumulation pass
     * @param scene Scene to attach to
     * @param iblShadowsRenderPipeline The IBL shadows render pipeline
     * @returns The accumulation pass
     */
    constructor(scene, iblShadowsRenderPipeline) {
        this._accumulationParams = new Vector4(0.0, 0.0, 0.0, 0.0);
        /** Enable the debug view for this pass */
        this.debugEnabled = false;
        this._enabled = true;
        /**
         * Observable that triggers when the accumulation texture is ready
         */
        this.onReadyObservable = new Observable();
        this._debugPassName = "Shadow Accumulation Debug Pass";
        this._remanence = 0.9;
        this._reset = true;
        this._resetId = 1;
        this._isMoving = false;
        this._movingId = 0;
        // the history of each camera accumulating its views (the eyes of a stereo or XR camera render in turn in each frame). The first camera
        // uses _oldAccumulationCopy and _oldPositionCopy
        this._histories = new Map();
        // whether _oldAccumulationCopy and _oldPositionCopy were the history of a camera: a camera taking them over gets the accumulation and the
        // positions of another view
        this._copiesHadOwner = false;
        this._debugSizeParams = new Vector4(0.0, 0.0, 0.0, 0.0);
        this._renderWhenGBufferReady = null;
        this._scene = scene;
        this._engine = scene.getEngine();
        this._renderPipeline = iblShadowsRenderPipeline;
        this._createTextures();
    }
    _createTextures() {
        const isWebGPU = this._engine.isWebGPU;
        const outputTextureOptions = {
            type: Constants.TEXTURETYPE_HALF_FLOAT,
            format: Constants.TEXTUREFORMAT_RGBA,
            samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
            generateDepthBuffer: false,
            generateMipMaps: false,
            shaderLanguage: isWebGPU ? 1 /* ShaderLanguage.WGSL */ : 0 /* ShaderLanguage.GLSL */,
            extraInitializationsAsync: async () => {
                if (isWebGPU) {
                    await Promise.all([import("../../ShadersWGSL/iblShadowAccumulation.fragment")]);
                }
                else {
                    await Promise.all([import("../../Shaders/iblShadowAccumulation.fragment")]);
                }
            },
        };
        this._outputTexture = new ProceduralTexture("shadowAccumulationPass", {
            width: this._engine.getRenderWidth(),
            height: this._engine.getRenderHeight(),
        }, "iblShadowAccumulation", this._scene, outputTextureOptions);
        this._outputTexture.refreshRate = -1;
        this._outputTexture.autoClear = false;
        this._outputTexture.onGeneratedObservable.addOnce(() => {
            this.onReadyObservable.notifyObservers();
        });
        // Need to set all the textures first so that the effect gets created with the proper uniforms.
        this._setOutputTextureBindings();
        this._renderWhenGBufferReady = this._render.bind(this);
        // Don't start rendering until the first vozelization is done.
        this._renderPipeline.onVoxelizationCompleteObservable.addOnce(() => {
            if (this._scene.geometryBufferRenderer) {
                this._scene.geometryBufferRenderer.getGBuffer().onAfterRenderObservable.add(this._renderWhenGBufferReady);
            }
        });
        // Create the accumulation texture for the previous frame.
        // We'll copy the output of the accumulation pass to this texture after each accumulation (for the camera of the accumulation).
        this._oldAccumulationCopy = this._createCopy("oldAccumulationRT", { width: this._engine.getRenderWidth(), height: this._engine.getRenderHeight() });
        this._copiesHadOwner = false;
        this._oldAccumulationCopy.onBeforeGenerationObservable.add(this._setAccumulationCopyBindings.bind(this));
        this._setAccumulationCopyBindings();
        // Create the local position texture for the previous frame.
        // We'll copy the local position texture to this texture after each accumulation (for the camera of the accumulation).
        this._oldPositionCopy = this._createCopy("oldLocalPositionRT", { width: this._engine.getRenderWidth(), height: this._engine.getRenderHeight() });
        this._updatePositionCopy();
        this._oldPositionCopy.onBeforeGenerationObservable.add(this._updatePositionCopy.bind(this));
    }
    /**
     * Creates a texture keeping a copy of a texture of the previous frame, rendered after each accumulation
     * @param name defines the name of the texture
     * @param size defines the size of the texture
     * @returns the texture
     */
    _createCopy(name, size) {
        const isWebGPU = this._engine.isWebGPU;
        const options = {
            type: Constants.TEXTURETYPE_HALF_FLOAT,
            format: Constants.TEXTUREFORMAT_RGBA,
            samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
            generateDepthBuffer: false,
            generateMipMaps: false,
            shaderLanguage: isWebGPU ? 1 /* ShaderLanguage.WGSL */ : 0 /* ShaderLanguage.GLSL */,
            extraInitializationsAsync: async () => {
                if (isWebGPU) {
                    await Promise.all([import("../../ShadersWGSL/pass.fragment")]);
                }
                else {
                    await Promise.all([import("../../Shaders/pass.fragment")]);
                }
            },
        };
        const texture = new ProceduralTexture(name, size, "pass", this._scene, options, false);
        texture.autoClear = false;
        // rendered by _render, not by the scene in each frame: the eyes of a stereo or XR camera accumulate in turn, each with its history
        texture.refreshRate = -1;
        texture.isEnabled = this._enabled;
        return texture;
    }
    /**
     * Gets the history of the accumulation of a camera, created when the camera first accumulates
     * @param camera defines the camera whose view is accumulated (an eye of a stereo or XR camera, or a camera)
     * @returns the history
     */
    _getHistory(camera) {
        let history = this._histories.get(camera);
        if (history) {
            return history;
        }
        let isFirst = true;
        for (const other of this._histories.values()) {
            if (other.accumulation === this._oldAccumulationCopy) {
                isFirst = false;
                break;
            }
        }
        let accumulation = this._oldAccumulationCopy;
        let position = this._oldPositionCopy;
        if (!isFirst) {
            accumulation = this._createCopy("oldAccumulationRT", this._oldAccumulationCopy.getSize());
            accumulation.onBeforeGenerationObservable.add(() => accumulation.setTexture("textureSampler", this._outputTexture));
            position = this._createCopy("oldLocalPositionRT", this._oldPositionCopy.getSize());
            position.onBeforeGenerationObservable.add(() => {
                const geometryBufferRenderer = this._scene.geometryBufferRenderer;
                if (geometryBufferRenderer) {
                    position.setTexture("textureSampler", geometryBufferRenderer.getGBuffer().textures[geometryBufferRenderer.getTextureIndex(GeometryBufferRenderer.POSITION_TEXTURE_TYPE)]);
                }
            });
        }
        // the first history accumulates as the pass always did (it resets if a reset is pending, and accumulates as moving if the camera
        // was reported moving); the other ones hold no accumulation yet, nor copies taken over from a camera that went away (the eyes of an
        // XR session replaced, for e.g.): their accumulation resets until both copies are written for their camera
        const copiesAreFresh = isFirst && !this._copiesHadOwner;
        this._copiesHadOwner ||= isFirst;
        history = {
            accumulation,
            position,
            resetId: isFirst && !this._reset ? this._resetId : 0,
            movingId: isFirst && this._isMoving ? this._movingId - 1 : this._movingId,
            viewUpdateFlag: camera ? camera.getViewMatrix().updateFlag : -1,
            written: copiesAreFresh,
            disposeObserver: null,
        };
        if (camera) {
            history.disposeObserver = camera.onDisposeObservable.addOnce(() => this._releaseHistory(camera));
        }
        this._histories.set(camera, history);
        return history;
    }
    _releaseHistory(camera) {
        const history = this._histories.get(camera);
        if (!history) {
            return;
        }
        this._histories.delete(camera);
        if (camera) {
            camera.onDisposeObservable.remove(history.disposeObserver);
        }
        if (history.accumulation !== this._oldAccumulationCopy) {
            history.accumulation.dispose();
            history.position.dispose();
        }
    }
    _setOutputTextureBindings(history, camera) {
        // the movement and the reset since the last accumulation of the history (camera): the eyes of a stereo or XR camera accumulate in turn
        const viewUpdateFlag = camera ? camera.getViewMatrix().updateFlag : -1;
        const isMoving = history ? history.movingId !== this._movingId || (!!camera && history.viewUpdateFlag !== viewUpdateFlag) : this._isMoving;
        const reset = history ? !history.written || history.resetId !== this._resetId : this.reset;
        const remanence = isMoving ? this.remanence : 0.99;
        this._accumulationParams.set(remanence, reset ? 1.0 : 0.0, this._renderPipeline.voxelGridSize, 0.0);
        this._outputTexture.setTexture("spatialBlurSampler", this._renderPipeline._getSpatialBlurTexture());
        this._outputTexture.setVector4("accumulationParameters", this._accumulationParams);
        const accumulation = history ? history.accumulation : this._oldAccumulationCopy;
        const position = history ? history.position : this._oldPositionCopy;
        this._outputTexture.setTexture("oldAccumulationSampler", accumulation ? accumulation : this._renderPipeline._dummyTexture2d);
        this._outputTexture.setTexture("prevPositionSampler", position ? position : this._renderPipeline._dummyTexture2d);
        const geometryBufferRenderer = this._scene.geometryBufferRenderer;
        if (!geometryBufferRenderer) {
            return false;
        }
        const velocityIndex = geometryBufferRenderer.getTextureIndex(GeometryBufferRenderer.VELOCITY_LINEAR_TEXTURE_TYPE);
        this._outputTexture.setTexture("motionSampler", geometryBufferRenderer.getGBuffer().textures[velocityIndex]);
        const wPositionIndex = geometryBufferRenderer.getTextureIndex(GeometryBufferRenderer.POSITION_TEXTURE_TYPE);
        this._outputTexture.setTexture("positionSampler", geometryBufferRenderer.getGBuffer().textures[wPositionIndex]);
        this.reset = false;
        this._isMoving = false;
        if (history) {
            history.resetId = this._resetId;
            history.movingId = this._movingId;
            history.viewUpdateFlag = viewUpdateFlag;
        }
        return true;
    }
    _updatePositionCopy() {
        const geometryBufferRenderer = this._scene.geometryBufferRenderer;
        if (geometryBufferRenderer) {
            const index = geometryBufferRenderer.getTextureIndex(GeometryBufferRenderer.POSITION_TEXTURE_TYPE);
            this._oldPositionCopy.setTexture("textureSampler", geometryBufferRenderer.getGBuffer().textures[index]);
        }
    }
    _setAccumulationCopyBindings() {
        this._oldAccumulationCopy.setTexture("textureSampler", this._outputTexture);
    }
    _render() {
        if (this.enabled && this._outputTexture.isReady() && this._outputTexture.getEffect()?.isReady()) {
            // the camera whose view the geometry buffer holds
            const camera = this._scene.activeCamera;
            const history = this._getHistory(camera);
            if (this._setOutputTextureBindings(history, camera)) {
                this._outputTexture.render();
                // the history of the camera for its next accumulation: its accumulated shadows and its positions (valid once both are written)
                let written = true;
                if (history.accumulation.isReady()) {
                    history.accumulation.render();
                }
                else {
                    written = false;
                }
                if (history.position.isReady()) {
                    history.position.render();
                }
                else {
                    written = false;
                }
                history.written = written;
            }
        }
    }
    /**
     * Called by render pipeline when canvas resized.
     * @param scaleFactor The factor by which to scale the canvas size.
     */
    resize(scaleFactor = 1.0) {
        const newSize = {
            width: Math.max(1.0, Math.floor(this._engine.getRenderWidth() * scaleFactor)),
            height: Math.max(1.0, Math.floor(this._engine.getRenderHeight() * scaleFactor)),
        };
        // Don't resize if the size is the same as the current size.
        if (this._outputTexture.getSize().width === newSize.width && this._outputTexture.getSize().height === newSize.height) {
            return;
        }
        this._outputTexture.resize(newSize, false);
        this._oldAccumulationCopy.resize(newSize, false);
        this._oldPositionCopy.resize({ width: this._engine.getRenderWidth(), height: this._engine.getRenderHeight() }, false);
        for (const history of this._histories.values()) {
            if (history.accumulation !== this._oldAccumulationCopy) {
                history.accumulation.resize(newSize, false);
                history.position.resize({ width: this._engine.getRenderWidth(), height: this._engine.getRenderHeight() }, false);
            }
        }
        this.reset = true;
    }
    _disposeTextures() {
        for (const camera of Array.from(this._histories.keys())) {
            this._releaseHistory(camera);
        }
        this._oldAccumulationCopy.dispose();
        this._oldPositionCopy.dispose();
        this._outputTexture.dispose();
    }
    /**
     * Checks if the pass is ready
     * @returns true if the pass is ready
     */
    isReady() {
        return (this._oldAccumulationCopy &&
            this._oldAccumulationCopy.isReady() &&
            this._oldPositionCopy &&
            this._oldPositionCopy.isReady() &&
            this._outputTexture.isReady() &&
            !(this._debugPassPP && !this._debugPassPP.isReady()));
    }
    /**
     * Disposes the associated resources
     */
    dispose() {
        if (this._scene.geometryBufferRenderer && this._renderWhenGBufferReady) {
            const gBuffer = this._scene.geometryBufferRenderer.getGBuffer();
            gBuffer.onAfterRenderObservable.removeCallback(this._renderWhenGBufferReady);
        }
        this._disposeTextures();
        if (this._debugPassPP) {
            this._debugPassPP.dispose();
        }
        this.onReadyObservable.clear();
    }
}
