/** @internal */
export class NativeHardwareTexture {
    get underlyingResource() {
        return this._nativeTexture;
    }
    constructor(existingTexture, deleter) {
        /**
         * Shared bgfx framebuffer lazily built for frame graph render targets that attach this texture.
         * The frame graph creates several render-target wrappers referencing the same texture; they all
         * reuse this single framebuffer so passes don't clobber each other (see ThinNativeEngine.bindFramebuffer).
         * @internal
         */
        this._frameGraphFramebuffer = null;
        this._deleter = deleter;
        this.set(existingTexture);
    }
    setUsage() { }
    set(hardwareTexture) {
        this._nativeTexture = hardwareTexture;
    }
    reset() {
        this._nativeTexture = null;
    }
    release() {
        if (this._nativeTexture) {
            this._deleter._deleteNativeTexture(this._nativeTexture);
        }
        this.reset();
    }
}
