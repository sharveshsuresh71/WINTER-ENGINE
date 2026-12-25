import { Constants } from "core/Engines/constants";
import { FrameGraphPostProcessTask } from "./postProcessTask";
import { ThinSSAO2BlurPostProcess } from "core/PostProcesses/thinSSAO2BlurPostProcess";
/**
 * @internal
 */
export class FrameGraphSSAO2BlurTask extends FrameGraphPostProcessTask {
    constructor(name, frameGraph, _isHorizontal, thinPostProcess) {
        super(name, frameGraph, thinPostProcess || new ThinSSAO2BlurPostProcess(name, frameGraph.engine, _isHorizontal));
        this._isHorizontal = _isHorizontal;
    }
    getClassName() {
        return "FrameGraphSSAO2BlurTask";
    }
    record(skipCreationOfDisabledPasses = false) {
        if (this.sourceTexture === undefined || this.depthTexture === undefined) {
            throw new Error(`FrameGraphSSAO2BlurTask "${this.name}": sourceTexture and depthTexture are required`);
        }
        const pass = super.record(skipCreationOfDisabledPasses, (context) => {
            context.setTextureSamplingMode(this.depthTexture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
        }, (context) => {
            context.bindTextureHandle(this._postProcessDrawWrapper.effect, "depthSampler", this.depthTexture);
        });
        this.postProcess.textureSize = this._isHorizontal ? this._outputWidth : this._outputHeight;
        return pass;
    }
}
