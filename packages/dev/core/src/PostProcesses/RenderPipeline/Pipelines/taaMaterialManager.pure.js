/** This file must only contain pure code and pure imports */
import { MaterialDefines } from "core/Materials/materialDefines";
import { MaterialPluginBase } from "core/Materials/materialPluginBase.pure";
import { RegisterMaterialPlugin, UnregisterMaterialPlugin } from "core/Materials/materialPluginManager.pure";
import { Vector2 } from "core/Maths/math.vector.pure";
import { RegisterClass } from "../../../Misc/typeStore";
class TAAJitterMaterialDefines extends MaterialDefines {
    constructor() {
        super(...arguments);
        this.TAA_JITTER = false;
    }
}
class TAAJitterMaterialPlugin extends MaterialPluginBase {
    get manager() {
        return this._manager;
    }
    set manager(manager) {
        if (this._manager === manager) {
            return;
        }
        this.dispose();
        this._manager = manager;
        manager?._materialPlugins.push(this);
        this._updateMaterial();
    }
    get isEnabled() {
        return this._manager?.isEnabled ?? false;
    }
    constructor(material) {
        super(material, TAAJitterMaterialPlugin.Name, 300, new TAAJitterMaterialDefines());
        this.registerForExtraEvents = true;
        this.doNotSerialize = true;
    }
    /** @internal */
    _updateMaterial() {
        this._enable(this.isEnabled);
        this.markAllDefinesAsDirty();
    }
    isCompatible() {
        return true;
    }
    getClassName() {
        return "TAAJitterMaterialPlugin";
    }
    prepareDefines(defines) {
        defines.TAA_JITTER = this.isEnabled;
    }
    getUniforms(shaderLanguage = 0 /* ShaderLanguage.GLSL */) {
        if (shaderLanguage === 0 /* ShaderLanguage.GLSL */) {
            return {
                ubo: [{ name: "taa_jitter", size: 2, type: "vec2" }],
                vertex: `
                    #ifdef TAA_JITTER
                    uniform vec2 taa_jitter;
                    #endif
                `,
            };
        }
        else {
            // WGSL reads the jitter from the scene uniform buffer of the pass (Scene.finalizeSceneUbo)
            return {};
        }
    }
    hardBindForSubMesh(uniformBuffer) {
        if (this.isEnabled && this._material.shaderLanguage !== 1 /* ShaderLanguage.WGSL */) {
            const jitter = this._manager.jitter;
            uniformBuffer.updateFloat2("taa_jitter", jitter.x, jitter.y);
        }
    }
    getCustomCode(shaderType, shaderLanguage = 0 /* ShaderLanguage.GLSL */) {
        // We jitter instead of modifying the camera so the velocity buffer stays unaffected
        // More info: https://sugulee.wordpress.com/2021/06/21/temporal-anti-aliasingtaa-tutorial/
        if (shaderType !== "vertex") {
            return null;
        }
        else if (shaderLanguage === 1 /* ShaderLanguage.WGSL */) {
            return {
                CUSTOM_VERTEX_MAIN_END: `
                    #ifdef TAA_JITTER
                    vertexOutputs.position += vec4f(scene.taaJitter * vertexOutputs.position.w, 0.0, 0.0);
                    #endif
                `,
            };
        }
        else {
            return {
                CUSTOM_VERTEX_MAIN_END: `
                    #ifdef TAA_JITTER
                    gl_Position.xy += taa_jitter * gl_Position.w;
                    #endif
                `,
            };
        }
    }
    dispose() {
        if (this._manager) {
            const index = this._manager._materialPlugins.indexOf(this);
            if (index !== -1) {
                this._manager._materialPlugins.splice(index, 1);
            }
        }
    }
}
TAAJitterMaterialPlugin.Name = "TAAJitter";
/**
 * Applies and manages the TAA jitter plugin on all materials.
 */
export class TAAMaterialManager {
    /**
     * Set to enable or disable the jitter offset on all materials.
     */
    get isEnabled() {
        return this._isEnabled;
    }
    set isEnabled(enabled) {
        if (this._isEnabled === enabled) {
            return;
        }
        this._isEnabled = enabled;
        for (const plugin of this._materialPlugins) {
            plugin._updateMaterial();
        }
    }
    /**
     * @internal Keeps the manager's jitter as the one a TAA post-process computed for its camera in this frame. The records of cameras that
     * stopped rendering are dropped: they would give no jitter anymore.
     * @param camera the camera the jitter was computed for (the parent of a rig)
     * @param frameId the engine's frame id
     */
    _setCameraJitter(camera, frameId) {
        for (const [other, record] of this._cameraJitters) {
            if (record.frameId < frameId - 1) {
                this._cameraJitters.delete(other);
            }
        }
        let record = this._cameraJitters.get(camera);
        if (!record) {
            record = { jitter: new Vector2(), frameId };
            this._cameraJitters.set(camera, record);
        }
        record.jitter.copyFrom(this.jitter);
        record.frameId = frameId;
    }
    /**
     * @internal Gets the jitter of a camera's view (WGSL): the jitter computed for that camera, or for the rig it is an eye of, in this frame or
     * the previous one. A manager used on its own, with no TAA post-process, gives its jitter to every camera's view.
     * @param camera the camera whose view is being rendered
     * @param frameId the engine's frame id
     * @returns the jitter, in clip space
     */
    _getCameraJitter(camera, frameId) {
        if (this._cameraJitters.size === 0) {
            return this.jitter;
        }
        let record = this._cameraJitters.get(camera);
        if (!record) {
            // the eyes are found in the rig of the TAA's camera: the frame graph unsets their rigParent while they render
            for (const [taaCamera, taaRecord] of this._cameraJitters) {
                if (taaCamera._rigCameras.includes(camera)) {
                    record = taaRecord;
                    break;
                }
            }
        }
        return record && record.frameId >= frameId - 1 ? record.jitter : Vector2.ZeroReadOnly;
    }
    /**
     * @param scene All materials in this scene will have a jitter offset applied to them.
     */
    constructor(scene) {
        this._isEnabled = true;
        /**
         * The current jitter offset to apply to all materials.
         */
        this.jitter = new Vector2();
        /**
         * @internal The jitter a TAA post-process computed for each of its cameras, and the frame it computed it in. In WGSL, the views of a camera
         * (each eye of its rig) get that camera's jitter, until the end of the next frame. With none, every camera's view gets the manager's jitter.
         */
        this._cameraJitters = new Map();
        /** @internal */
        this._materialPlugins = [];
        this._isDisposed = false;
        this._scene = scene;
        // WGSL materials read the jitter of the scene's manager from its uniform buffer (Scene.finalizeSceneUbo)
        scene._taaMaterialManager = this;
        for (const material of scene.materials) {
            this._getPlugin(material);
        }
        TAAMaterialManager._LiveCount++;
        // a new material gets the manager of its scene
        RegisterMaterialPlugin(TAAJitterMaterialPlugin.Name, (material) => material.getScene()._taaMaterialManager?._getPlugin(material) ?? null);
    }
    /**
     * Disposes of the material manager.
     */
    dispose() {
        if (this._isDisposed) {
            return;
        }
        this._isDisposed = true;
        if (this._scene._taaMaterialManager === this) {
            this._scene._taaMaterialManager = null;
        }
        if (--TAAMaterialManager._LiveCount === 0) {
            UnregisterMaterialPlugin(TAAJitterMaterialPlugin.Name);
        }
        this._cameraJitters.clear();
        const plugins = this._materialPlugins.splice(0, this._materialPlugins.length);
        for (const plugin of plugins) {
            plugin.manager = null;
        }
    }
    /** @internal */
    _getPlugin(material) {
        if (!material.pluginManager) {
            return null;
        }
        let plugin = material.pluginManager.getPlugin(TAAJitterMaterialPlugin.Name);
        if (!plugin) {
            plugin = new TAAJitterMaterialPlugin(material);
        }
        plugin.manager = this;
        return plugin;
    }
}
// the material plugin factory is global: it stays registered while a manager of any scene is not disposed
TAAMaterialManager._LiveCount = 0;
let _Registered = false;
/**
 * Register side effects for taaMaterialManager.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterTaaMaterialManager() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    RegisterClass(`BABYLON.TAAJitterMaterialPlugin`, TAAJitterMaterialPlugin);
}
