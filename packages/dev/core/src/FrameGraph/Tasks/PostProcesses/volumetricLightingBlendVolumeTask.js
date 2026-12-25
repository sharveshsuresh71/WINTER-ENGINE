import { Vector3, Matrix } from "core/Maths/math.vector.pure";
import { Constants } from "core/Engines/constants";
import { ThinPassPostProcess } from "core/PostProcesses/thinPassPostProcess";
import { GetCameraEyes } from "core/Cameras/cameraEyes.functions";
import { FrameGraphPostProcessTask } from "./postProcessTask";
/**
 * @internal
 */
class VolumetricLightingBlendVolumeThinPostProcess extends ThinPassPostProcess {
    _gatherImports(useWebGPU, list) {
        if (useWebGPU) {
            this._webGPUReady = true;
            list.push(Promise.all([import("../../../ShadersWGSL/pass.fragment"), import("../../../ShadersWGSL/volumetricLightingBlendVolume.fragment")]));
        }
        else {
            list.push(Promise.all([import("../../../Shaders/pass.fragment"), import("../../../Shaders/volumetricLightingBlendVolume.fragment")]));
        }
        super._gatherImports(useWebGPU, list);
    }
    constructor(name, engine = null, enableExtinction = false, options) {
        super(name, engine, {
            ...options,
            fragmentShader: "volumetricLightingBlendVolume",
            samplers: ["depthSampler"],
            uniforms: ["invProjection", "outputTextureSize", "extinction"],
            defines: enableExtinction ? ["#define DUAL_SOURCE_BLENDING", "#define USE_EXTINCTION"] : undefined,
        });
        /**
         * The transformation from the clip space of the camera to the clip space of the output texture, when the camera renders in a viewport of
         * the texture (an eye of a stereo or XR camera rendering side by side with the other eye). Null when the camera renders to the whole texture.
         */
        this.clipToTarget = null;
        this.outputTextureWidth = 0;
        this.outputTextureHeight = 0;
        this.extinction = new Vector3(0, 0, 0);
        this.enableExtinction = false;
        this._invProjection = new Matrix();
        this.enableExtinction = enableExtinction;
        this.alphaMode = enableExtinction ? Constants.ALPHA_DUAL_SRC0_ADD_SRC1xDST : Constants.ALPHA_ADD;
    }
    bind(noDefaultBindings = false) {
        super.bind(noDefaultBindings);
        const effect = this.drawWrapper.effect;
        this._invProjection.copyFrom(this.camera.getProjectionMatrix());
        if (this.clipToTarget) {
            // reconstruct from the coordinates of the whole texture
            this._invProjection.multiplyToRef(this.clipToTarget, this._invProjection);
        }
        this._invProjection.invert();
        effect.setMatrix("invProjection", this._invProjection);
        effect.setFloat2("outputTextureSize", this.outputTextureWidth, this.outputTextureHeight);
        effect.setVector3("extinction", this.extinction);
    }
}
/**
 * @internal
 */
export class FrameGraphVolumetricLightingBlendVolumeTask extends FrameGraphPostProcessTask {
    constructor(name, frameGraph, enableExtinction = false) {
        super(name, frameGraph, new VolumetricLightingBlendVolumeThinPostProcess(name, frameGraph.engine, enableExtinction));
    }
    getClassName() {
        return "FrameGraphVolumetricLightingBlendVolumeTask";
    }
    _getEyes() {
        // the extinction is computed with the projection of each eye of a stereo or XR camera (the in-scattering is only added)
        return this.postProcess.enableExtinction ? GetCameraEyes(this.camera) : null;
    }
    record(skipCreationOfDisabledPasses = false) {
        if (this.sourceTexture === undefined || this.depthTexture === undefined || this.camera === undefined) {
            throw new Error(`FrameGraphVolumetricLightingBlendVolumeTask "${this.name}": sourceTexture, depthTexture and camera are required`);
        }
        const pass = super.record(skipCreationOfDisabledPasses, undefined, (context) => {
            this.postProcess.camera = this._currentEye ?? this.camera;
            this.postProcess.clipToTarget = this._currentEye ? this._currentEyeClipToTarget : null;
            context.bindTextureHandle(this._postProcessDrawWrapper.effect, "depthSampler", this.depthTexture);
        });
        pass.addDependencies(this.depthTexture);
        this.postProcess.outputTextureWidth = this._outputWidth;
        this.postProcess.outputTextureHeight = this._outputHeight;
        return pass;
    }
}
