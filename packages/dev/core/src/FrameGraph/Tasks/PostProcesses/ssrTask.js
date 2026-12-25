import { Constants } from "core/Engines/constants";
import { GetCameraEyes } from "core/Cameras/cameraEyes.functions";
import { FrameGraphPostProcessTask } from "./postProcessTask";
import { ThinSSRPostProcess } from "core/PostProcesses/thinSSRPostProcess";
// what the reflections to blur hold where nothing reflects (see screenSpaceReflection2.fragment, SSR_USE_BLUR)
const NoReflection = { r: 0, g: 0, b: 0, a: 0 };
/**
 * @internal
 */
export class FrameGraphSSRTask extends FrameGraphPostProcessTask {
    constructor(name, frameGraph, thinPostProcess) {
        super(name, frameGraph, thinPostProcess || new ThinSSRPostProcess(name, frameGraph.scene));
    }
    getClassName() {
        return "FrameGraphSSRTask";
    }
    _getEyes() {
        // the eyes of a stereo or XR camera reflect with their own views and projections
        return GetCameraEyes(this.camera);
    }
    record(skipCreationOfDisabledPasses = false) {
        if (this.sourceTexture === undefined ||
            this.normalTexture === undefined ||
            this.depthTexture === undefined ||
            this.reflectivityTexture === undefined ||
            this.camera === undefined) {
            throw new Error(`FrameGraphSSRTask "${this.name}": sourceTexture, normalTexture, depthTexture, reflectivityTexture and camera are required`);
        }
        // The output is the source with its reflections, unless the reflections are blurred: the output then holds the reflections alone
        // (the source outside the eyes of a stereo or XR camera would be blurred into them as reflections)
        this._sourceIsImageOfOutput = !this.postProcess.useBlur;
        // Outside the eyes, the reflections to blur are cleared to no reflection (what the shader writes where nothing reflects): the blur
        // reads around each pixel, and a gap between the eyes would hold a previous frame's reflections (a viewport that shrinks)
        this._clearColorOutsideEyes = this.postProcess.useBlur ? NoReflection : null;
        const pass = super.record(skipCreationOfDisabledPasses, (context) => {
            this.postProcess.camera = this.camera;
            context.setTextureSamplingMode(this.normalTexture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
            context.setTextureSamplingMode(this.depthTexture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
            context.setTextureSamplingMode(this.reflectivityTexture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
            if (this.backDepthTexture) {
                context.setTextureSamplingMode(this.backDepthTexture, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
            }
        }, (context) => {
            this.postProcess.camera = this._currentEye ?? this.camera;
            this.postProcess._clipToTarget = this._currentEye ? this._currentEyeClipToTarget : null;
            context.bindTextureHandle(this._postProcessDrawWrapper.effect, "normalSampler", this.normalTexture);
            context.bindTextureHandle(this._postProcessDrawWrapper.effect, "depthSampler", this.depthTexture);
            context.bindTextureHandle(this._postProcessDrawWrapper.effect, "reflectivitySampler", this.reflectivityTexture);
            if (this.backDepthTexture) {
                context.bindTextureHandle(this._postProcessDrawWrapper.effect, "backDepthSampler", this.backDepthTexture);
            }
            if (this.postProcess.enableAutomaticThicknessComputation) {
                this._postProcessDrawWrapper.effect.setFloat("backSizeFactor", 1);
            }
        });
        pass.addDependencies([this.normalTexture, this.depthTexture, this.reflectivityTexture]);
        this.postProcess.textureWidth = this._sourceWidth;
        this.postProcess.textureHeight = this._sourceHeight;
        return pass;
    }
}
