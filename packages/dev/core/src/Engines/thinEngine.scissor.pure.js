/** This file must only contain pure code and pure imports */
import { ThinEngine } from "./thinEngine.pure";
let _Registered = false;
/**
 * Registers the WebGL scissor implementation on ThinEngine.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterThinEngineScissor() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    ThinEngine.prototype.enableScissor = function (x, y, width, height) {
        const gl = this._gl;
        if (this._lazyClearPending) {
            // the recorded clear is issued with the scissor state it was recorded with
            this._flushLazyClear();
        }
        // Change state
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, y, width, height);
    };
    ThinEngine.prototype.disableScissor = function () {
        const gl = this._gl;
        if (this._lazyClearPending) {
            this._flushLazyClear();
        }
        gl.disable(gl.SCISSOR_TEST);
    };
}
