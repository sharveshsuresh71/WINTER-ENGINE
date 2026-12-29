import { Constants } from "../Engines/constants";
import { GetEyeIndex } from "../Cameras/cameraEyes.functions";
/**
 * Configuration needed for prepass-capable materials
 */
export class PrePassConfiguration {
    constructor() {
        /**
         * Previous world matrices of meshes carrying this material
         * Used for computing velocity
         */
        this.previousWorldMatrices = {};
        /**
         * Previous bones of meshes carrying this material
         * Used for computing velocity
         */
        this.previousBones = {};
        // The velocity histories of the eyes of a rig after the first (the first eye's, and a single view's, is this configuration), created the
        // first time an eye renders: each eye reads and writes its own previous matrices (see GetEyeIndex)
        this._eyeConfigurations = null;
        // Per-target velocity histories for custom offscreen PrePassRenderTargets so an offscreen velocity pass never overwrites the scene's
        // previous pose before the main camera draws on the same frame.
        this._targetConfigurations = null;
    }
    /**
     * @internal
     * Gets the configuration holding the velocity history of the prepass target and view being rendered: this configuration for the scene's
     * default target (eye 0), a per-eye configuration for rig eyes after the first, and a WeakMap-isolated configuration per custom offscreen
     * PrePassRenderTarget so custom velocity passes do not overwrite the scene's previous pose on the same frame.
     * @param scene defines the scene being rendered
     * @param prePassRenderTarget optional active prepass render target
     * @returns the configuration holding the history of the target and view
     */
    _getEyeConfiguration(scene, prePassRenderTarget) {
        if (prePassRenderTarget && scene.prePassRenderer && prePassRenderTarget !== scene.prePassRenderer.defaultRT) {
            const targets = (this._targetConfigurations ??= new WeakMap());
            let targetConfig = targets.get(prePassRenderTarget);
            if (!targetConfig) {
                targetConfig = new PrePassConfiguration();
                targets.set(prePassRenderTarget, targetConfig);
            }
            return targetConfig._getEyeConfiguration(scene);
        }
        const eye = GetEyeIndex(scene.activeCamera);
        if (eye === 0) {
            return this;
        }
        const eyes = (this._eyeConfigurations ??= []);
        return (eyes[eye - 1] ??= new PrePassConfiguration());
    }
    /**
     * Add the required uniforms to the current list.
     * @param uniforms defines the current uniform list.
     */
    static AddUniforms(uniforms) {
        uniforms.push("previousWorld", "previousViewProjection", "mPreviousBones");
    }
    /**
     * Add the required samplers to the current list.
     * @param samplers defines the current sampler list.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    static AddSamplers(samplers) {
        // pass
    }
    /**
     * Binds the material data.
     * @param effect defines the effect to update
     * @param scene defines the scene the material belongs to.
     * @param mesh The mesh
     * @param world World matrix of this mesh
     * @param isFrozen Is the material frozen
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    bindForSubMesh(effect, scene, mesh, world, isFrozen) {
        if (scene.prePassRenderer && scene.prePassRenderer.enabled && scene.prePassRenderer.currentRTisSceneRT) {
            if (scene.prePassRenderer.getIndex(Constants.PREPASS_VELOCITY_TEXTURE_TYPE) !== -1 ||
                scene.prePassRenderer.getIndex(Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE) !== -1) {
                // the velocity history of the view being rendered (each eye of a rig has its own)
                const history = this._getEyeConfiguration(scene);
                if (!history.previousWorldMatrices[mesh.uniqueId]) {
                    history.previousWorldMatrices[mesh.uniqueId] = world.clone();
                }
                // WGSL shaders read the camera's previous view-projection from the scene uniform buffer (Scene.finalizeSceneUbo)
                if (effect.shaderLanguage !== 1 /* ShaderLanguage.WGSL */) {
                    if (!history.previousViewProjection) {
                        history.previousViewProjection = scene.getTransformMatrix().clone();
                        history.currentViewProjection = scene.getTransformMatrix().clone();
                    }
                    const engine = scene.getEngine();
                    if (history.currentViewProjection.updateFlag !== scene.getTransformMatrix().updateFlag) {
                        // First update of the prepass configuration for this rendering pass
                        history._lastUpdateFrameId = engine.frameId;
                        history.previousViewProjection.copyFrom(history.currentViewProjection);
                        history.currentViewProjection.copyFrom(scene.getTransformMatrix());
                    }
                    else if (history._lastUpdateFrameId !== engine.frameId) {
                        // The scene transformation did not change from the previous frame (so no camera motion), we must update previousViewProjection accordingly
                        history._lastUpdateFrameId = engine.frameId;
                        history.previousViewProjection.copyFrom(history.currentViewProjection);
                    }
                    effect.setMatrix("previousViewProjection", history.previousViewProjection);
                }
                effect.setMatrix("previousWorld", history.previousWorldMatrices[mesh.uniqueId]);
                // kept in place for the next frame of the view (no allocation)
                history.previousWorldMatrices[mesh.uniqueId].copyFrom(world);
            }
        }
    }
}
