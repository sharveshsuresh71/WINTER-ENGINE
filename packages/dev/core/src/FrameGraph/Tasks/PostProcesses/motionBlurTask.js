import { FrameGraphPostProcessTask } from "./postProcessTask";
import { GetCameraEyes } from "core/Cameras/cameraEyes.functions";
import { ThinMotionBlurPostProcess } from "core/PostProcesses/thinMotionBlurPostProcess";
/**
 * Task which applies a motion blur post process.
 */
export class FrameGraphMotionBlurTask extends FrameGraphPostProcessTask {
    /**
     * Constructs a new motion blur task.
     * @param name The name of the task.
     * @param frameGraph The frame graph this task belongs to.
     * @param thinPostProcess The thin post process to use for the task. If not provided, a new one will be created.
     */
    constructor(name, frameGraph, thinPostProcess) {
        super(name, frameGraph, thinPostProcess || new ThinMotionBlurPostProcess(name, frameGraph.scene));
        // the blurred image replaces the source: outside the eyes of a stereo or XR camera, the output keeps the source
        this._sourceIsImageOfOutput = true;
    }
    getClassName() {
        return "FrameGraphMotionBlurTask";
    }
    _getEyes() {
        // the object based motion blur only reads the velocities
        return this.postProcess.isObjectBased ? null : GetCameraEyes(this.camera ?? this._frameGraph.scene.activeCamera);
    }
    record(skipCreationOfDisabledPasses = false) {
        if (this.sourceTexture === undefined) {
            throw new Error(`FrameGraphMotionBlurTask "${this.name}": sourceTexture is required`);
        }
        const pass = super.record(skipCreationOfDisabledPasses, undefined, (context) => {
            // the eye being blurred, else the camera given to the task (a camera rendering a single view, or one eye), whose matrices may
            // not be the active ones of the scene
            this.postProcess._eye = this._currentEye ?? this.camera ?? null;
            this.postProcess._clipToTarget = this._currentEye ? this._currentEyeClipToTarget : null;
            if (this.velocityTexture) {
                context.bindTextureHandle(this._postProcessDrawWrapper.effect, "velocitySampler", this.velocityTexture);
            }
            else if (this.postProcess.isObjectBased) {
                throw new Error(`FrameGraphMotionBlurTask "${this.name}": velocityTexture is required for object-based motion blur`);
            }
            if (this.depthTexture) {
                context.bindTextureHandle(this._postProcessDrawWrapper.effect, "depthSampler", this.depthTexture);
            }
            else if (!this.postProcess.isObjectBased) {
                throw new Error(`FrameGraphMotionBlurTask "${this.name}": depthTexture is required for screen-based motion blur`);
            }
        });
        pass.addDependencies(this.velocityTexture);
        pass.addDependencies(this.depthTexture);
        this.postProcess.textureWidth = this._sourceWidth;
        this.postProcess.textureHeight = this._sourceHeight;
        return pass;
    }
}
