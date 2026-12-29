import { EffectWrapper } from "../Materials/effectRenderer.pure";
import { Matrix, TmpVectors } from "../Maths/math.vector.pure";
/**
 * Post process used to apply a motion blur post process
 */
export class ThinMotionBlurPostProcess extends EffectWrapper {
    _gatherImports(useWebGPU, list) {
        if (useWebGPU) {
            this._webGPUReady = true;
            list.push(import("../ShadersWGSL/motionBlur.fragment"));
        }
        else {
            list.push(import("../Shaders/motionBlur.fragment"));
        }
    }
    /**
     * Constructs a new motion blur post process
     * @param name Name of the effect
     * @param scene The scene the effect belongs to
     * @param options Options to configure the effect
     */
    constructor(name, scene, options) {
        super({
            ...options,
            name,
            engine: scene.getEngine(),
            useShaderStore: true,
            useAsPostProcess: true,
            fragmentShader: ThinMotionBlurPostProcess.FragmentUrl,
            uniforms: ThinMotionBlurPostProcess.Uniforms,
            samplers: ThinMotionBlurPostProcess.Samplers,
            defines: ThinMotionBlurPostProcess.Defines,
        });
        this._invViewProjection = Matrix.Identity();
        this._previousViewProjection = Matrix.Identity();
        // the view-projection of the previous frame of each camera: the eyes of a rig (stereo or XR camera) are post-processed in turn in each frame,
        // and so are the cameras a post-process is shared by
        this._previousViewProjections = new WeakMap();
        /**
         * Defines how much the image is blurred by the movement. Default value is equal to 1
         */
        this.motionStrength = 1;
        this._motionBlurSamples = 32;
        this._isObjectBased = true;
        /**
         * The width of the source texture
         */
        this.textureWidth = 0;
        /**
         * The height of the source texture
         */
        this.textureHeight = 0;
        /**
         * The camera to blur the view of, with its matrices: an eye (rig camera) when the eyes of a stereo or XR camera render side by side in
         * the textures, or the camera a frame graph task is given (null to blur the view of the active camera of the scene)
         * @internal
         */
        this._eye = null;
        /**
         * The transformation from the clip space of the eye (_eye) to the clip space of the textures, which the eye renders in a viewport of
         * @internal
         */
        this._clipToTarget = null;
        this._scene = scene;
        this._applyMode();
    }
    /**
     * Gets the number of iterations that are used for motion blur quality. Default value is equal to 32
     */
    get motionBlurSamples() {
        return this._motionBlurSamples;
    }
    /**
     * Sets the number of iterations to be used for motion blur quality
     */
    set motionBlurSamples(samples) {
        this._motionBlurSamples = samples;
        this._updateEffect();
    }
    /**
     * Gets whether or not the motion blur post-process is in object based mode.
     */
    get isObjectBased() {
        return this._isObjectBased;
    }
    /**
     * Sets whether or not the motion blur post-process is in object based mode.
     */
    set isObjectBased(value) {
        if (this._isObjectBased === value) {
            return;
        }
        this._isObjectBased = value;
        this._applyMode();
    }
    bind(noDefaultBindings = false) {
        super.bind(noDefaultBindings);
        const effect = this._drawWrapper.effect;
        effect.setFloat2("screenSize", this.textureWidth, this.textureHeight);
        effect.setFloat("motionScale", this._scene.getAnimationRatio());
        effect.setFloat("motionStrength", this.motionStrength);
        if (!this.isObjectBased) {
            const eye = this._eye;
            const viewProjection = TmpVectors.Matrix[0];
            let projection = this._scene.getProjectionMatrix();
            if (eye) {
                // project to the coordinates of the whole textures, and reconstruct from them
                projection = eye.getProjectionMatrix();
                if (this._clipToTarget) {
                    projection = projection.multiplyToRef(this._clipToTarget, TmpVectors.Matrix[1]);
                }
                eye.getViewMatrix().multiplyToRef(projection, viewProjection);
            }
            else {
                viewProjection.copyFrom(this._scene.getTransformMatrix());
            }
            viewProjection.invertToRef(this._invViewProjection);
            effect.setMatrix("inverseViewProjection", this._invViewProjection);
            const previousViewProjection = this._getPreviousViewProjection(eye ?? this._scene.activeCamera);
            effect.setMatrix("prevViewProjection", previousViewProjection);
            previousViewProjection.copyFrom(viewProjection);
            effect.setMatrix("projection", projection);
        }
    }
    _updateEffect() {
        const defines = [
            "#define GEOMETRY_SUPPORTED",
            "#define SAMPLES " + this._motionBlurSamples.toFixed(1),
            this._isObjectBased ? "#define OBJECT_BASED" : "#define SCREEN_BASED",
        ];
        this.updateEffect(defines.join("\n"));
    }
    _getPreviousViewProjection(camera) {
        if (!camera) {
            return this._previousViewProjection;
        }
        let previousViewProjection = this._previousViewProjections.get(camera);
        if (!previousViewProjection) {
            // a camera starts from the view-projection of the last mode change, as the first camera always did
            previousViewProjection = this._previousViewProjection.clone();
            this._previousViewProjections.set(camera, previousViewProjection);
        }
        return previousViewProjection;
    }
    _applyMode() {
        this._updateEffect();
        this._previousViewProjection.copyFrom(this._scene.getTransformMatrix());
        this._previousViewProjections = new WeakMap();
    }
}
/**
 * The fragment shader url
 */
ThinMotionBlurPostProcess.FragmentUrl = "motionBlur";
/**
 * The list of uniforms used by the effect
 */
ThinMotionBlurPostProcess.Uniforms = ["motionStrength", "motionScale", "screenSize", "inverseViewProjection", "prevViewProjection", "projection"];
/**
 * The list of samplers used by the effect
 */
ThinMotionBlurPostProcess.Samplers = ["velocitySampler", "depthSampler"];
/**
 * The default defines used by the effect
 */
ThinMotionBlurPostProcess.Defines = "#define GEOMETRY_SUPPORTED\n#define SAMPLES 64.0\n#define OBJECT_BASED";
