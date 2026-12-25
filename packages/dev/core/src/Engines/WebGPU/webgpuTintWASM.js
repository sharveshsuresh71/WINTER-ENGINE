import { Logger } from "core/Misc/logger";
import { Tools } from "../../Misc/tools.pure";
/** @internal */
export class WebGPUTintWASM {
    /** @internal */
    static _IsTwgslLoaded() {
        return !!WebGPUTintWASM._Twgsl;
    }
    /** @internal */
    static _AreTwgslOptionsCompatibleWithLoaded(requested) {
        if (!WebGPUTintWASM._Twgsl) {
            return true;
        }
        const resolvedRequested = {
            ...WebGPUTintWASM._TwgslDefaultOptions,
            ...requested,
        };
        if (resolvedRequested.twgsl) {
            return resolvedRequested.twgsl === WebGPUTintWASM._Twgsl;
        }
        const loaded = WebGPUTintWASM._LoadedTwgslOptions;
        if (loaded) {
            if (loaded.twgsl) {
                return false;
            }
            return resolvedRequested.jsPath === loaded.jsPath && resolvedRequested.wasmPath === loaded.wasmPath;
        }
        return false;
    }
    // eslint-disable-next-line @typescript-eslint/naming-convention
    async initTwgsl(twgslOptions) {
        if (WebGPUTintWASM._Twgsl) {
            return;
        }
        twgslOptions = twgslOptions || {};
        twgslOptions = {
            ...WebGPUTintWASM._TwgslDefaultOptions,
            ...twgslOptions,
        };
        if (twgslOptions.twgsl) {
            WebGPUTintWASM._Twgsl = twgslOptions.twgsl;
            WebGPUTintWASM._LoadedTwgslOptions = { ...twgslOptions };
            return;
        }
        if (twgslOptions.jsPath && twgslOptions.wasmPath) {
            await Tools.LoadBabylonScriptAsync(twgslOptions.jsPath);
        }
        if (self.twgsl) {
            const loadedTwgsl = await self.twgsl(Tools.GetBabylonScriptURL(twgslOptions.wasmPath));
            if (!WebGPUTintWASM._Twgsl) {
                WebGPUTintWASM._Twgsl = loadedTwgsl;
                WebGPUTintWASM._LoadedTwgslOptions = { ...twgslOptions };
            }
            return;
        }
        throw new Error("twgsl is not available.");
    }
    convertSpirV2WGSL(code, disableUniformityAnalysis = false) {
        const ccode = WebGPUTintWASM._Twgsl.convertSpirV2WGSL(code, WebGPUTintWASM.DisableUniformityAnalysis || disableUniformityAnalysis);
        if (WebGPUTintWASM.ShowWGSLShaderCode) {
            Logger.Log(ccode);
            Logger.Log("***********************************************");
        }
        return WebGPUTintWASM.DisableUniformityAnalysis || disableUniformityAnalysis ? "diagnostic(off, derivative_uniformity);\n" + ccode : ccode;
    }
}
// Default twgsl options.
/** @internal */
WebGPUTintWASM._TwgslDefaultOptions = {
    jsPath: `${Tools._DefaultCdnUrl}/twgsl/twgsl.js`,
    wasmPath: `${Tools._DefaultCdnUrl}/twgsl/twgsl.wasm`,
};
WebGPUTintWASM.ShowWGSLShaderCode = false;
WebGPUTintWASM.DisableUniformityAnalysis = false;
WebGPUTintWASM._Twgsl = null;
WebGPUTintWASM._LoadedTwgslOptions = undefined;
