import { EffectWrapper } from "core/Materials/effectRenderer.pure";
import { EngineStore } from "../Engines/engineStore";
/**
 * PassPostProcess which produces an output the same as it's input
 */
export class ThinPassPostProcess extends EffectWrapper {
    _gatherImports(useWebGPU, list) {
        if (useWebGPU) {
            this._webGPUReady = true;
            list.push(Promise.all([import("../ShadersWGSL/pass.fragment")]));
        }
        else {
            list.push(Promise.all([import("../Shaders/pass.fragment")]));
        }
        super._gatherImports(useWebGPU, list);
    }
    /**
     * Constructs a new pass post process
     * @param name Name of the effect
     * @param engine Engine to use to render the effect. If not provided, the last created engine will be used
     * @param options Options to configure the effect
     */
    constructor(name, engine = null, options) {
        const localOptions = {
            name,
            engine: engine || EngineStore.LastCreatedEngine,
            useShaderStore: true,
            useAsPostProcess: true,
            fragmentShader: ThinPassPostProcess.FragmentUrl,
            ...options,
        };
        if (!localOptions.engine) {
            localOptions.engine = EngineStore.LastCreatedEngine;
        }
        super(localOptions);
    }
}
/**
 * The fragment shader url
 */
ThinPassPostProcess.FragmentUrl = "pass";
/**
 * PassCubePostProcess which produces an output the same as it's input (which must be a cube texture)
 */
export class ThinPassCubePostProcess extends EffectWrapper {
    _gatherImports(useWebGPU, list) {
        if (useWebGPU) {
            this._webGPUReady = true;
            list.push(Promise.all([import("../ShadersWGSL/passCube.fragment")]));
        }
        else {
            list.push(Promise.all([import("../Shaders/passCube.fragment")]));
        }
        super._gatherImports(useWebGPU, list);
    }
    /**
     * Creates the PassCubePostProcess
     * @param name Name of the effect
     * @param engine Engine to use to render the effect. If not provided, the last created engine will be used
     * @param options Options to configure the effect
     */
    constructor(name, engine = null, options) {
        super({
            ...options,
            name,
            engine: engine || EngineStore.LastCreatedEngine,
            useShaderStore: true,
            useAsPostProcess: true,
            fragmentShader: ThinPassCubePostProcess.FragmentUrl,
            defines: "#define POSITIVEX",
        });
        this._face = 0;
    }
    /**
     * Updates the effect, and keeps a reference to it for the current face
     * @param args the arguments of EffectWrapper.updateEffect
     */
    updateEffect(...args) {
        super.updateEffect(...args);
        this._keepEffectForFace();
    }
    _keepEffectForFace() {
        const effect = this._drawWrapper.effect;
        // _face is not initialized yet when the base constructor creates the +X effect
        const index = this._face ?? 0;
        this._faceEffects ??= [null, null, null, null, null, null];
        const keptEffect = this._faceEffects[index];
        if (keptEffect === effect) {
            return;
        }
        if (effect) {
            effect._refCount++;
        }
        this._faceEffects[index] = effect;
        keptEffect?.dispose();
    }
    /**
     * Disposes of the pass and releases the effects kept for the faces
     * @param _ignored kept for backward compatibility
     */
    dispose(_ignored = false) {
        if (this._faceEffects) {
            for (const effect of this._faceEffects) {
                effect?.dispose();
            }
            this._faceEffects = undefined;
        }
        super.dispose(_ignored);
    }
    /**
     * Gets or sets the cube face to display.
     *  * 0 is +X
     *  * 1 is -X
     *  * 2 is +Y
     *  * 3 is -Y
     *  * 4 is +Z
     *  * 5 is -Z
     */
    get face() {
        return this._face;
    }
    set face(value) {
        // Only the six face indices select a shader variant (and a slot for its effect)
        if (!Number.isInteger(value) || value < 0 || value > 5) {
            return;
        }
        this._face = value;
        switch (this._face) {
            case 0:
                this.updateEffect("#define POSITIVEX");
                break;
            case 1:
                this.updateEffect("#define NEGATIVEX");
                break;
            case 2:
                this.updateEffect("#define POSITIVEY");
                break;
            case 3:
                this.updateEffect("#define NEGATIVEY");
                break;
            case 4:
                this.updateEffect("#define POSITIVEZ");
                break;
            case 5:
                this.updateEffect("#define NEGATIVEZ");
                break;
        }
    }
}
/**
 * The fragment shader url
 */
ThinPassCubePostProcess.FragmentUrl = "passCube";
