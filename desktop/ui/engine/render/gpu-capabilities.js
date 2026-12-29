// GPU capability detection and quality selection.
//
// detectGraphics() probes the browser for WebGL 2 (the renderer requires it), WebGPU, and the limits the
// engine's quality presets depend on. chooseQuality() turns that into a tier, and says why. A GPU that
// cannot run the renderer at all gets an explicit "unsupported" result with a message, not a blank canvas.
// QualityController switches tiers on a live Renderer at runtime.
import { classifyGpu, PRESETS } from "./quality.js";
import { applyQuality } from "./quality-apply.js";
function probeWebGl(canvas, kind) {
    if (!canvas)
        return null;
    try {
        return canvas.getContext(kind, { antialias: false, failIfMajorPerformanceCaveat: false }) ?? null;
    }
    catch {
        return null;
    }
}
async function probeWebGpu(gpu) {
    if (!gpu)
        return { available: false, reason: "navigator.gpu is not present in this browser" };
    try {
        const adapter = await gpu.requestAdapter();
        if (!adapter)
            return { available: false, reason: "WebGPU is present but no adapter was granted" };
        // adapter.info (vendor, architecture, description) and isFallbackAdapter are what identify a
        // software renderer on WebGPU. The WebGL renderer-string check does not apply here.
        const info = adapter.info ?? {};
        const fallback = adapter.isFallbackAdapter === true;
        return {
            available: true,
            software: fallback || /swiftshader|llvmpipe|software/i.test(`${info.description ?? ""} ${info.vendor ?? ""}`),
            adapter: {
                features: [...(adapter.features ?? [])].map(String).sort(),
                maxTextureDimension2D: Number(adapter.limits?.maxTextureDimension2D ?? 0),
                vendor: String(info.vendor ?? ""),
                architecture: String(info.architecture ?? ""),
                description: String(info.description ?? ""),
                isFallbackAdapter: fallback,
            },
        };
    }
    catch (err) {
        return { available: false, reason: `WebGPU adapter request failed: ${err.message}` };
    }
}
export async function detectGraphics(opts = {}) {
    const createCanvas = opts.createCanvas ?? (() => (typeof document !== "undefined" ? document.createElement("canvas") : null));
    const gpu = opts.gpu === undefined ? (typeof navigator !== "undefined" ? navigator.gpu ?? null : null) : opts.gpu;
    const canvas = createCanvas();
    const gl2 = probeWebGl(canvas, "webgl2");
    const gl1 = gl2 ? null : probeWebGl(canvas, "webgl");
    const gl = gl2 ?? gl1;
    const api = gl2 ? "webgl2" : gl1 ? "webgl1" : "none";
    let renderer = "";
    let vendor = "";
    const limits = { maxTextureSize: 0, maxSamples: 0, maxColorAttachments: 0 };
    const extensions = { colorBufferFloat: false, anisotropicFiltering: false };
    if (gl) {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        renderer = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? "");
        vendor = String((dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)) ?? "");
        limits.maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
        limits.maxColorAttachments = gl2 ? Number(gl.getParameter(gl.MAX_COLOR_ATTACHMENTS)) || 0 : 0;
        limits.maxSamples = gl2 ? Number(gl.getParameter(gl.MAX_SAMPLES)) || 0 : 0;
        extensions.colorBufferFloat = !!gl.getExtension("EXT_color_buffer_float");
        extensions.anisotropicFiltering = !!(gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("MOZ_EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic"));
    }
    const software = /swiftshader|llvmpipe|software|microsoft basic/i.test(renderer);
    const missing = [];
    if (api === "none")
        missing.push("WebGL is not available");
    else if (api === "webgl1")
        missing.push("WebGL 2 is required and this browser only offers WebGL 1");
    if (api !== "none" && limits.maxTextureSize < 2048)
        missing.push(`maximum texture size ${limits.maxTextureSize} is below the 2048 minimum`);
    return {
        api, renderer, vendor, software, limits, extensions,
        webgpu: await probeWebGpu(gpu),
        missing,
    };
}
/**
 * Chooses a tier from the detected capabilities. A manual override wins, but a limit the preset cannot
 * meet is reported. Otherwise the tier comes from the GPU class (classifyGpu), which already requires a
 * texture larger than the shadow maps of the higher tiers.
 */
export function chooseQuality(caps, override) {
    if (caps.api !== "webgl2") {
        return {
            tier: null, preset: null, fallback: "unsupported",
            reasons: caps.missing.slice(),
            message: "This computer's graphics cannot run WINTER ENGINE: WebGL 2 is required. Update the graphics driver, turn on hardware acceleration in the browser, or try another browser.",
        };
    }
    const reasons = [];
    let tier;
    if (override) {
        tier = override;
        reasons.push(`manual override: ${override}`);
    }
    else {
        const c = classifyGpu({ renderer: caps.renderer, maxTextureSize: caps.limits.maxTextureSize });
        tier = c.tier;
        reasons.push(c.reason);
    }
    let fallback = "none";
    // A manual override is kept even when the GPU cannot hold its shadow map, and the result is flagged.
    if (override && PRESETS[override].shadowMapSize > caps.limits.maxTextureSize) {
        reasons.push(`warning: the GPU's largest texture (${caps.limits.maxTextureSize}) is smaller than the ${override} shadow map; the override is kept`);
        fallback = "limited";
    }
    return { tier, preset: PRESETS[tier], fallback, reasons };
}
/**
 * Switches the quality tier of a live Renderer. Each switch reuses the previous shadow map when its size
 * is unchanged. The history records every change, so the tier in effect is always known.
 */
export class QualityController {
    constructor(renderer, initial) {
        this.renderer = renderer;
        this.log = [];
        this.changes = 0;
        this.tierNow = initial;
        this.applied = applyQuality(renderer, PRESETS[initial]);
    }
    get tier() { return this.tierNow; }
    get current() { return this.applied; }
    /** The most recent changes (up to HISTORY_LIMIT). */
    history() { return this.log; }
    /** Total number of tier changes since construction, including those no longer in history(). */
    changeCount() { return this.changes; }
    set(tier) {
        if (!(tier in PRESETS))
            throw new Error(`unknown quality tier "${tier}"`);
        if (tier === this.tierNow)
            return this.applied;
        this.applied = applyQuality(this.renderer, PRESETS[tier], this.applied);
        this.log.push({ from: this.tierNow, to: tier });
        this.changes++;
        if (this.log.length > QualityController.HISTORY_LIMIT)
            this.log.splice(0, this.log.length - QualityController.HISTORY_LIMIT);
        this.tierNow = tier;
        return this.applied;
    }
}
// Only the most recent changes are kept, so a long session that switches often does not grow memory.
QualityController.HISTORY_LIMIT = 100;
