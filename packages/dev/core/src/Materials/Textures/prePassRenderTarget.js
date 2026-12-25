import { MultiRenderTarget } from "./multiRenderTarget.pure";
import { ImageProcessingPostProcess } from "../../PostProcesses/imageProcessingPostProcess";
/**
 * A multi render target designed to render the prepass.
 * Prepass is a scene component used to render information in multiple textures
 * alongside with the scene materials rendering.
 * Note : This is an internal class, and you should NOT need to instanciate this.
 * Only the `PrePassRenderer` should instanciate this class.
 * It is more likely that you need a regular `MultiRenderTarget`
 * @internal
 */
export class PrePassRenderTarget extends MultiRenderTarget {
    constructor(name, renderTargetTexture, size, count, scene, options) {
        super(name, size, count, scene, options);
        /**
         * @internal
         */
        this._beforeCompositionPostProcesses = [];
        /**
         * @internal
         */
        this._internalTextureDirty = false;
        /**
         * Is this render target enabled for prepass rendering
         */
        this.enabled = false;
        /**
         * Render target associated with this prePassRenderTarget
         * If this is `null`, it means this prePassRenderTarget is associated with the scene
         */
        this.renderTargetTexture = null;
        /**
         * The output of the camera that last rendered the scene through this target (null: the canvas). The target has its size.
         * Set by the prepass renderer on the targets of the scene, which have no `renderTargetTexture`.
         * @internal
         */
        this._output = null;
        /**
         * The outputs (null: the canvas) of the cameras that rendered the scene through this target since it was last given to an output of
         * another size. When they are all resized away from its size, it follows them (instead of a new target being created for them).
         * @internal
         */
        this._outputs = [];
        /**
         * The last render of the scene (counted by the prepass renderer) this target is used in (-1: none yet): a camera rendered the scene
         * through it, or the scene or a camera schedules its `renderTargetTexture` (see prePassTexturePlan)
         * @internal
         */
        this._renderId = -1;
        /**
         * The first entry of the plan of the prepass renderer for the `renderTargetTexture` of this target (-1: none, see prePassTexturePlan)
         * @internal
         */
        this._planIndex = -1;
        this.renderTargetTexture = renderTargetTexture;
    }
    /**
     * Creates a composition effect for this RT
     * @internal
     */
    _createCompositionEffect() {
        this.imageProcessingPostProcess = new ImageProcessingPostProcess("prePassComposition", 1, null, undefined, this._engine);
        this.imageProcessingPostProcess._updateParameters();
    }
    /**
     * Checks that the size of this RT is still adapted to the desired render size.
     * @internal
     */
    _checkSize() {
        // An independent render target sizes its prepass, unless its prepass must keep the size of the canvas (renderers sharing textures of
        // the prepass, post-processes keeping state sized from their input). A target of the scene has the size of the output it renders
        // for: the prepass renderer selects it by that size, so this only resizes it when that output itself (or the canvas) was resized.
        const rtt = this.renderTargetTexture && !this._scene?.prePassRenderer?._keepsCanvasSizeFor(this) ? this.renderTargetTexture : null;
        const output = (rtt ?? this._output)?.renderTarget;
        const requiredWidth = output?.width ?? this._engine.getRenderWidth(true);
        const requiredHeight = output?.height ?? this._engine.getRenderHeight(true);
        const width = this.getRenderWidth();
        const height = this.getRenderHeight();
        if (width !== requiredWidth || height !== requiredHeight) {
            this.resize({ width: requiredWidth, height: requiredHeight });
            this._internalTextureDirty = true;
        }
    }
    /**
     * Changes the number of render targets in this MRT
     * Be careful as it will recreate all the data in the new texture.
     * @param count new texture count
     * @param options Specifies texture types and sampling modes for new textures
     * @param textureNames Specifies the names of the textures (optional)
     */
    updateCount(count, options, textureNames) {
        super.updateCount(count, options, textureNames);
        this._internalTextureDirty = true;
    }
    /**
     * Resets the post processes chains applied to this RT.
     * @internal
     */
    _resetPostProcessChain() {
        this._beforeCompositionPostProcesses.length = 0;
    }
    /**
     * Diposes this render target
     */
    dispose() {
        const scene = this._scene;
        super.dispose();
        if (scene && scene.prePassRenderer) {
            scene.prePassRenderer._removeRenderTarget(this);
            scene.prePassRenderer._onRenderTargetDisposed(this);
        }
        this._output = null;
        // (undefined when the base constructor disposes an unsupported target)
        if (this._outputs) {
            this._outputs.length = 0;
        }
        if (this.imageProcessingPostProcess) {
            this.imageProcessingPostProcess.dispose();
        }
        if (this.renderTargetTexture) {
            this.renderTargetTexture._prePassRenderTarget = null;
        }
        if (this._outputPostProcess) {
            this._outputPostProcess.autoClear = true;
            this._outputPostProcess.restoreDefaultInputTexture();
            this._outputPostProcess._prePassLink = null;
        }
    }
}
