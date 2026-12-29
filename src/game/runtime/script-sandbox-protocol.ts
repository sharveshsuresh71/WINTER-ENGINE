/**
 * Versioned message protocol shared by the main thread and the browser script Worker.
 *
 * Every message that crosses the worker boundary is a plain object of the shape
 * `{ v, id, kind, payload }`. Nothing travels by live reference: encodeMessage() deep-copies what
 * is sent, decodeMessage() only accepts messages whose shape was validated, and the receiver
 * deep-copies what arrives, so a mutation on one side is never observable on the other and no
 * function, class instance or DOM node can cross the port.
 */
import type { ScriptDiagnostic, ScriptValue } from "./script-runtime.js";

/** Bumped whenever the message shape changes; both sides refuse any other version. */
export const SCRIPT_SANDBOX_VERSION = 1;
/** Wall-clock budget for one script run before the main thread terminates the worker. */
export const DEFAULT_RUN_TIMEOUT_MS = 1000;
export const MAX_RUN_TIMEOUT_MS = 5000;
/** Default cap on the serialised size of a run's result plus logs. */
export const DEFAULT_MAX_RESULT_BYTES = 256 * 1024;
export const MAX_SOURCE_CHARS = 200000;
/** Matches RuntimeScriptSystem.record(): only the first lines of a stack are kept. */
export const MAX_STACK_LINES = 6;

export type ScriptPhase = ScriptDiagnostic["phase"];

/** Machine-readable reason a run failed, so callers never have to parse messages. */
export type SandboxErrorCode =
    | "worker-unavailable"
    | "disposed"
    | "timeout"
    | "worker-crashed"
    | "bad-protocol"
    | "not-serialisable"
    | "result-too-large"
    | "output-too-large"
    | "compile-error"
    | "script-error"
    | "network-not-denied"
    | "invalid-request";

export interface SandboxErrorPayload {
    message: string;
    stack?: string;
    code: SandboxErrorCode;
}

/** What the worker proved about network capabilities before any script ran. */
export interface NetworkDenialReport {
    /** Globals that were redefined to `undefined` before any script ran. */
    denied: string[];
    /** `typeof` of each capability inside the worker after the denial. Anything but "undefined" fails closed. */
    probes: Record<string, string>;
}

export interface SandboxRunPayload {
    scriptId: string;
    source: string;
    phase: ScriptPhase;
    timeoutMs: number;
    maxResultBytes: number;
    /** Plain snapshot of the capability API, deep-copied; no live engine reference crosses. */
    api?: ScriptValue;
    event?: { name: string; payload?: ScriptValue };
    /** Engine elapsed time, copied into the diagnostic the caller receives. */
    time: number;
}

export interface SandboxResultPayload {
    ok: boolean;
    value?: ScriptValue | null;
    logs?: string[];
    error?: SandboxErrorPayload;
    network?: NetworkDenialReport;
}

export interface SandboxRequest {
    v: number;
    id: number;
    kind: "run";
    payload: SandboxRunPayload;
}

export interface SandboxResponse {
    v: number;
    id: number;
    kind: "result";
    payload: SandboxResultPayload;
}

export type SandboxMessage = SandboxRequest | SandboxResponse;

const PHASES: readonly string[] = ["compile", "start", "update", "event", "stop"];

export function isPhase(value: unknown): value is ScriptPhase {
    return typeof value === "string" && PHASES.includes(value);
}

/** Keeps the wall-clock budget inside 1 ms .. MAX_RUN_TIMEOUT_MS, defaulting on nonsense input. */
export function clampTimeout(ms: unknown): number {
    const value = typeof ms === "number" && Number.isFinite(ms) ? Math.floor(ms) : DEFAULT_RUN_TIMEOUT_MS;
    return Math.min(Math.max(1, value), MAX_RUN_TIMEOUT_MS);
}

/** Keeps a byte limit a positive integer, falling back when it is missing or unusable. */
export function normalizeLimit(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

let requestCounter = 0;
/** Monotonic per-process request id so responses can be correlated with their request. */
export function nextRequestId(): number {
    requestCounter = (requestCounter + 1) % Number.MAX_SAFE_INTEGER;
    return requestCounter;
}

export function createRunRequest(id: number, payload: SandboxRunPayload): SandboxRequest {
    return { v: SCRIPT_SANDBOX_VERSION, id, kind: "run", payload };
}

export function createResultResponse(id: number, payload: SandboxResultPayload): SandboxResponse {
    return { v: SCRIPT_SANDBOX_VERSION, id, kind: "result", payload };
}

/**
 * Deep copy for everything that crosses the port. structuredClone (the same algorithm postMessage
 * uses) when available, JSON round-trip otherwise. Throws on values that cannot cross at all, which
 * the caller reports as `not-serialisable` instead of silently mangling.
 */
export function deepCopy<T>(value: T): T {
    const clone = (globalThis as { structuredClone?: <V>(input: V) => V }).structuredClone;
    if (typeof clone === "function") return clone(value);
    return JSON.parse(JSON.stringify(value)) as T;
}

export function encodeMessage<T>(message: T): T {
    return deepCopy(message);
}

export type DecodeResult =
    | { ok: true; message: SandboxMessage }
    | { ok: false; reason: string; id: number | null };

/**
 * Validates an inbound message. On failure the request id is recovered when it is readable, so the
 * caller can still answer a version or kind mismatch instead of letting the request time out.
 */
export function decodeMessage(raw: unknown): DecodeResult {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, reason: "the message is not a plain object", id: null };
    }
    const message = raw as Partial<SandboxMessage>;
    const id = typeof message.id === "number" && Number.isInteger(message.id) && message.id >= 0 ? message.id : null;
    if (message.v !== SCRIPT_SANDBOX_VERSION) {
        return { ok: false, reason: `unsupported protocol version ${String(message.v)}`, id };
    }
    if (id === null) {
        return { ok: false, reason: "the request id must be a non-negative integer", id: null };
    }
    if (message.kind === "run") {
        const payload = message.payload as Partial<SandboxRunPayload> | undefined;
        if (
            typeof payload !== "object" ||
            payload === null ||
            typeof payload.scriptId !== "string" ||
            payload.scriptId.length === 0 ||
            typeof payload.source !== "string" ||
            !isPhase(payload.phase) ||
            typeof payload.timeoutMs !== "number" ||
            typeof payload.maxResultBytes !== "number" ||
            typeof payload.time !== "number"
        ) {
            return { ok: false, reason: "the run payload is missing required fields", id };
        }
        return { ok: true, message: message as SandboxRequest };
    }
    if (message.kind === "result") {
        const payload = message.payload as Partial<SandboxResultPayload> | undefined;
        if (typeof payload !== "object" || payload === null || typeof payload.ok !== "boolean") {
            return { ok: false, reason: "the result payload must carry a boolean ok field", id };
        }
        if (!payload.ok && (typeof payload.error !== "object" || payload.error === null || typeof payload.error.message !== "string")) {
            return { ok: false, reason: "a failed result must carry an error with a message", id };
        }
        return { ok: true, message: message as SandboxResponse };
    }
    return { ok: false, reason: `unknown request kind ${String(message.kind)}`, id };
}

/** UTF-8 byte length of a string, without allocating when TextEncoder is absent. */
export function utf8ByteLength(text: string): number {
    const Encoder = (globalThis as { TextEncoder?: new () => { encode(input: string): { length: number } } }).TextEncoder;
    if (typeof Encoder === "function") return new Encoder().encode(text).length;
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code < 0x80) bytes += 1;
        else if (code < 0x800) bytes += 2;
        else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i++; }
        else bytes += 3;
    }
    return bytes;
}

/** Serialised size of a value, or the reason it cannot cross the boundary at all. */
export function jsonSizeBytes(value: unknown): { ok: true; bytes: number } | { ok: false; reason: string } {
    let text: string | undefined;
    try {
        text = JSON.stringify(value);
    } catch (error) {
        return { ok: false, reason: `the value is not JSON-serialisable: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (typeof text !== "string") return { ok: false, reason: "the value has no JSON representation" };
    return { ok: true, bytes: utf8ByteLength(text) };
}

export function truncateStack(stack: string): string {
    return stack.split("\n").slice(0, MAX_STACK_LINES).join("\n");
}

/**
 * Message and (truncated) stack of anything thrown. Duck-typed on purpose: errors raised inside the
 * worker or a vm context are cross-realm and are NOT `instanceof Error` on this side.
 */
export function errorToParts(error: unknown): { message: string; stack?: string } {
    if (error && typeof error === "object") {
        const candidate = error as { message?: unknown; stack?: unknown };
        const message = typeof candidate.message === "string" && candidate.message ? candidate.message : String(error);
        const stack = typeof candidate.stack === "string" && candidate.stack ? truncateStack(candidate.stack) : undefined;
        return { message, stack };
    }
    return { message: String(error) };
}

/** Builds the exact ScriptDiagnostic shape RuntimeScriptSystem records, so callers see one shape. */
export function makeDiagnostic(fields: { scriptId: string; phase: ScriptPhase; message: string; stack?: string; time: number }): ScriptDiagnostic {
    const diagnostic: ScriptDiagnostic = {
        scriptId: fields.scriptId,
        phase: fields.phase,
        message: fields.message,
        time: fields.time,
    };
    if (fields.stack) diagnostic.stack = truncateStack(fields.stack);
    return diagnostic;
}
