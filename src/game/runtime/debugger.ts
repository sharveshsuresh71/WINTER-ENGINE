// Runtime Debugger — Breakpoints, stepping, variable inspection for WINTER ENGINE
//
// Provides a debugging interface for the game runtime with:
//   - Breakpoint management (conditional, hit count, log points)
//   - Step execution (step into, over, out, continue)
//   - Variable inspection (scope chain, watch expressions)
//   - Call stack inspection
//   - Integration with editor via message passing

export type DebugValue = 
  | { type: "undefined" | "null" }
  | { type: "boolean"; value: boolean }
  | { type: "number"; value: number }
  | { type: "string"; value: string }
  | { type: "object"; className: string; properties: DebugProperty[]; length?: number }
  | { type: "array"; length: number; elements: DebugValue[] }
  | { type: "function"; name: string; source?: string }
  | { type: "reference"; id: number; preview: string };

export interface DebugProperty {
  name: string;
  value: DebugValue;
  writable?: boolean;
  configurable?: boolean;
}

export interface StackFrame {
  id: number;
  functionName: string;
  sourceFile: string;
  lineNumber: number;
  columnNumber: number;
  scopeChain: Scope[];
  thisValue?: DebugValue;
}

export interface Scope {
  type: "local" | "closure" | "global" | "with" | "module";
  name: string;
  variables: DebugProperty[];
}

export interface Breakpoint {
  id: number;
  sourceFile: string;
  lineNumber: number;
  columnNumber?: number;
  condition?: string;
  hitCount?: number;
  hitCountCondition?: "==" | ">=" | "<=" | "%";
  logMessage?: string;
  enabled: boolean;
  verified: boolean;
}

export interface WatchExpression {
  id: number;
  expression: string;
  value?: DebugValue;
  error?: string;
}

export interface DebugEvent {
  type: "break" | "step" | "continue" | "exception" | "breakpoint" | "output";
  reason?: string;
  threadId: number;
  stackFrames?: StackFrame[];
  breakpointId?: number;
  output?: string;
  category?: "console" | "debug" | "stderr" | "stdout";
}

export interface Thread {
  id: number;
  name: string;
  state: "running" | "paused" | "terminated";
  currentFrame?: StackFrame;
}

export interface DebuggerOptions {
  enableSourceMaps: boolean;
  maxStackDepth: number;
  maxVariableDepth: number;
  maxArrayLength: number;
  maxStringLength: number;
  breakOnUncaughtException: boolean;
  breakOnCaughtException: boolean;
}

export interface DebuggerAPI {
  // Breakpoint management
  setBreakpoint(file: string, line: number, column?: number, condition?: string): Promise<Breakpoint>;
  removeBreakpoint(id: number): Promise<void>;
  enableBreakpoint(id: number, enabled: boolean): Promise<void>;
  getBreakpoints(): Breakpoint[];

  // Execution control
  continue(threadId?: number): Promise<void>;
  pause(threadId?: number): Promise<void>;
  stepInto(threadId: number): Promise<void>;
  stepOver(threadId: number): Promise<void>;
  stepOut(threadId: number): Promise<void>;
  restartFrame(threadId: number, frameId: number): Promise<void>;

  // Stack & scopes
  getThreads(): Promise<Thread[]>;
  getStackTrace(threadId: number, startFrame?: number, levels?: number): Promise<StackFrame[]>;
  getScopes(frameId: number): Promise<Scope[]>;
  getVariables(scopeId: string): Promise<DebugProperty[]>;

  // Watch expressions
  addWatchExpression(expression: string): Promise<WatchExpression>;
  removeWatchExpression(id: number): Promise<void>;
  evaluateWatchExpression(id: number, frameId: number): Promise<DebugValue>;

  // Evaluation
  evaluate(expression: string, frameId?: number, context?: "repl" | "watch" | "hover"): Promise<DebugValue>;

  // Events
  onEvent(callback: (event: DebugEvent) => void): void;
  offEvent(callback: (event: DebugEvent) => void): void;
}

/**
 * Debug value formatter for serialization.
 */
export function formatValue(value: any, depth = 0, maxDepth = 3): DebugValue {
  if (depth > maxDepth) {
    return { type: "object", className: "...", properties: [] };
  }

  if (value === undefined) return { type: "undefined" };
  if (value === null) return { type: "null" };

  switch (typeof value) {
    case "boolean": return { type: "boolean", value };
    case "number": return { type: "number", value };
    case "string":
      return value.length > 1000
        ? { type: "string", value: value.slice(0, 1000) + "..." }
        : { type: "string", value };
    case "function":
      return { type: "function", name: value.name || "anonymous", source: value.toString().slice(0, 500) };
    case "object": {
      if (Array.isArray(value)) {
        return {
          type: "array",
          length: value.length,
          elements: value.slice(0, 50).map((v, i) => formatValue(v, depth + 1, maxDepth)),
        };
      }
      const proto = Object.getPrototypeOf(value);
      const className = proto?.constructor?.name || "Object";
      const properties: DebugProperty[] = [];

      for (const key of Object.keys(value).slice(0, 100)) {
        try {
          const desc = Object.getOwnPropertyDescriptor(value, key);
          const val = desc?.get ? "[Getter]" : value[key];
          properties.push({
            name: key,
            value: formatValue(val, depth + 1, maxDepth),
            writable: desc?.writable,
            configurable: desc?.configurable,
          });
        } catch {
          properties.push({
            name: key,
            value: { type: "string", value: "<error>" },
          });
        }
      }
      return { type: "object", className, properties };
    }
    case "symbol":
      return { type: "string", value: value.toString() };
    default:
      return { type: "string", value: String(value) };
  }
}

/**
 * Safe evaluation in a sandboxed context.
 */
export function safeEval(expression: string, context: Record<string, any> = {}): DebugValue {
  try {
    // Create a sandboxed evaluation context
    const sandbox = {
      ...context,
      console: {
        log: (...args: any[]) => args.map(String).join(" "),
        warn: (...args: any[]) => args.map(String).join(" "),
        error: (...args: any[]) => args.map(String).join(" "),
      },
      Math,
      Date,
      JSON,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Map,
      Set,
      Promise,
      Error,
      TypeError,
      ReferenceError,
      RangeError,
      SyntaxError,
    };

    // Use Function constructor for safer eval (no access to outer scope)
    const fn = new Function("with (this) { return (" + expression + "); }");
    const result = fn.call(sandbox);
    return formatValue(result);
  } catch (error) {
    return {
      type: "object",
      className: "Error",
      properties: [
        { name: "message", value: { type: "string", value: error instanceof Error ? error.message : String(error) } },
        { name: "name", value: { type: "string", value: error instanceof Error ? error.name : "Error" } },
      ],
    };
  }
}

/**
 * Source map support for mapping compiled line numbers to original.
 */
export interface SourceMapConsumer {
  originalPositionFor(generated: { line: number; column: number }): { source: string; line: number; column: number; name?: string } | null;
  generatedPositionFor(original: { source: string; line: number; column: number }): { line: number; column: number } | null;
  sources: string[];
  sourceContent(source: string): string | null;
}

export function createSourceMapConsumer(sourceMap: any): SourceMapConsumer {
  // Minimal implementation - production would use source-map library
  return {
    originalPositionFor: (pos) => pos,
    generatedPositionFor: (pos) => pos,
    sources: [],
    sourceContent: () => null,
  };
}

/**
 * Debug protocol message types for editor communication.
 */
export type DebugMessage =
  | { type: "initialize"; options: DebuggerOptions }
  | { type: "launch"; program: string; args: string[]; cwd: string }
  | { type: "attach"; processId: number }
  | { type: "disconnect"; terminateDebuggee: boolean }
  | { type: "setBreakpoints"; source: string; breakpoints: { line: number; condition?: string }[] }
  | { type: "configurationDone" }
  | { type: "continue"; threadId: number }
  | { type: "pause"; threadId: number }
  | { type: "next"; threadId: number }
  | { type: "stepIn"; threadId: number }
  | { type: "stepOut"; threadId: number }
  | { type: "stackTrace"; threadId: number; startFrame: number; levels: number }
  | { type: "scopes"; frameId: number }
  | { type: "variables"; variablesReference: string }
  | { type: "evaluate"; expression: string; frameId?: number; context: "repl" | "watch" | "hover" }
  | { type: "watch"; expression: string }
  | { type: "setVariable"; variablesReference: string; name: string; value: string }
  | { type: "source"; source: string; sourceReference: number }
  | { type: "threads" }
  | { type: "terminateThreads"; threadIds: number[] };

export type DebugResponse =
  | { type: "initialized" }
  | { type: "stopped"; reason: string; threadId: number; stackFrames: StackFrame[] }
  | { type: "continued"; threadId: number; allThreadsContinued: boolean }
  | { type: "breakpoint"; breakpoint: Breakpoint }
  | { type: "breakpoints"; breakpoints: Breakpoint[] }
  | { type: "stackTrace"; frames: StackFrame[] }
  | { type: "scopes"; scopes: Scope[] }
  | { type: "variables"; variables: DebugProperty[] }
  | { type: "evaluate"; result: DebugValue }
  | { type: "watch"; watch: WatchExpression }
  | { type: "threads"; threads: Thread[] }
  | { type: "output"; output: string; category: string }
  | { type: "error"; message: string; code?: number }
  | { type: "terminated" };

/**
 * In-memory breakpoint manager.
 */
export class BreakpointManager {
  private breakpoints = new Map<number, Breakpoint>();
  private byLocation = new Map<string, Set<number>>(); // "file:line" -> breakpoint IDs
  private nextId = 1;

  setBreakpoint(file: string, line: number, column?: number, condition?: string): Breakpoint {
    const key = `${file}:${line}`;
    const existing = this.byLocation.get(key);
    if (existing && existing.size > 0) {
      // Return existing breakpoint
      const id = existing.values().next().value!;
      return this.breakpoints.get(id)!;
    }

    const bp: Breakpoint = {
      id: this.nextId++,
      sourceFile: file,
      lineNumber: line,
      columnNumber: column,
      condition,
      enabled: true,
      verified: true,
    };
    this.breakpoints.set(bp.id, bp);
    if (!this.byLocation.has(key)) this.byLocation.set(key, new Set());
    this.byLocation.get(key)!.add(bp.id);
    return bp;
  }

  removeBreakpoint(id: number): boolean {
    const bp = this.breakpoints.get(id);
    if (!bp) return false;
    const key = `${bp.sourceFile}:${bp.lineNumber}`;
    this.byLocation.get(key)?.delete(id);
    this.breakpoints.delete(id);
    return true;
  }

  enableBreakpoint(id: number, enabled: boolean): Breakpoint | null {
    const bp = this.breakpoints.get(id);
    if (!bp) return null;
    bp.enabled = enabled;
    return bp;
  }

  getBreakpoints(): Breakpoint[] {
    return Array.from(this.breakpoints.values());
  }

  getBreakpointsAt(file: string, line: number): Breakpoint[] {
    const key = `${file}:${line}`;
    const ids = this.byLocation.get(key);
    if (!ids) return [];
    return Array.from(ids).map(id => this.breakpoints.get(id)!).filter(Boolean);
  }

  checkBreakpoint(file: string, line: number, context: Record<string, any>): Breakpoint | null {
    const bps = this.getBreakpointsAt(file, line);
    for (const bp of bps) {
      if (!bp.enabled || !bp.verified) continue;
      if (bp.condition) {
        try {
          const result = safeEval(bp.condition, context);
          if (result.type === "boolean" && !result.value) continue;
        } catch {
          continue;
        }
      }
      if (bp.hitCount !== undefined && bp.hitCountCondition) {
        // Would need hit count tracking
      }
      return bp;
    }
    return null;
  }
}

/**
 * Call stack capture utility.
 */
export function captureStackTrace(maxDepth = 50): StackFrame[] {
  const stack = new Error().stack?.split("\n").slice(1) ?? [];
  const frames: StackFrame[] = [];

  for (let i = 0; i < Math.min(stack.length, maxDepth); i++) {
    const line = stack[i]!.trim();
    const match = line.match(/at\s+(.+?)\s+\(?(?:(.+?):(\d+):(\d+)|(.+?):(\d+):(\d+))\)?/);
    if (match) {
      const [, func, file1, line1, col1, file2, line2, col2] = match;
      frames.push({
        id: i,
        functionName: func || "anonymous",
        sourceFile: file1 || file2 || "unknown",
        lineNumber: parseInt(line1 || line2 || "0"),
        columnNumber: parseInt(col1 || col2 || "0"),
        scopeChain: [],
      });
    }
  }

  return frames;
}

/**
 * Variable inspection helpers.
 */
export function getVariableNames(obj: any): string[] {
  const names = new Set<string>();
  let current = obj;
  while (current && current !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(current)) {
      names.add(key);
    }
    current = Object.getPrototypeOf(current);
  }
  return Array.from(names);
}

export function getScopeVariables(scope: any): DebugProperty[] {
  const props: DebugProperty[] = [];
  for (const name of getVariableNames(scope)) {
    try {
      const value = scope[name];
      props.push({
        name,
        value: formatValue(value),
        writable: true,
        configurable: true,
      });
    } catch {
      props.push({ name, value: { type: "string", value: "<error>" } });
    }
  }
  return props;
}