import { createHash } from "node:crypto";
// One tool registry for every AI client (CLI agent, local models, MCP, remote ChatGPT).
// One permission model, one approval path, one operation history with undo, and optimistic
// concurrency so two clients cannot overwrite each other silently. No I/O here: the host
// supplies persistence and approval, so the same code runs in Node, the CLI and the editor.

export type Scope = "read" | "write";

export interface Client {
  id: string;
  /** "read" only for remote connections; add "write" for local clients that may change the scene. */
  scopes: Scope[];
  /** Local writes still ask the approver. Only set true for trusted, scripted clients. Remote clients never get it. */
  autoApprove?: boolean;
}

export interface WriteRequest {
  client: string;
  tool: string;
  resources: string[];
  summary: string;
  /** Scene version the change was planned against. The commit is refused if the scene has moved on. */
  version: number;
  /** Hash of the exact operation (tool, input, planned scene). An approval is for this hash only. */
  opHash: string;
}
export type Approver = (req: WriteRequest) => boolean | Promise<boolean>;

export interface ToolDef<I = any> {
  name: string;
  kind: Scope;
  /** Validates the raw input. Throws with a readable message. */
  parse: (input: unknown) => I;
  /** Read tools return data. Write tools return the next scene and the summary of what changed. */
  run?: (input: I, ctx: ToolCtx) => unknown | Promise<unknown>;
  plan?: (input: I, scene: SceneDoc) => { next: SceneDoc; resources: string[]; summary: string };
}

export interface ToolCtx {
  scene: SceneDoc;
  live?: LiveRuntime;
}

/** Read-only access to the running game. The host supplies it; without it, runtime tools report "not attached". */
export interface LiveRuntime {
  entities(): { id: number; name: string }[];
}

export interface SceneDoc {
  formatVersion: 1;
  nextId: number;
  entities: { id: number; name: string; parent: number | null; transform: any; components: Record<string, any> }[];
}

export interface CallResult {
  ok: boolean;
  data?: unknown;
  error?: { code: "denied" | "unknown_tool" | "invalid_input" | "not_approved" | "conflict" | "persist_failed" | "failed"; message: string };
  version?: number;
}

export interface AuditEntry {
  seq: number;
  client: string;
  tool: string;
  ok: boolean;
  resources: string[];
  error?: string;
  version: number;
}

interface HistoryItem { before: SceneDoc; client: string; tool: string; resources: string[] }

/**
 * Holds the scene, its version and its history. Commits are checked against the version the caller
 * read; a stale write is refused. If persisting fails, the scene is restored before the error is thrown.
 */
export class SceneStore {
  private doc: SceneDoc;
  private ver = 1;
  private past: HistoryItem[] = [];
  private future: HistoryItem[] = [];

  constructor(initial: SceneDoc, private persist?: (doc: SceneDoc) => void | Promise<void>) {
    this.doc = clone(initial);
  }

  get version(): number { return this.ver; }
  read(): { scene: SceneDoc; version: number } { return { scene: clone(this.doc), version: this.ver }; }
  historyLength(): number { return this.past.length; }

  async commit(next: SceneDoc, expectedVersion: number, item: Omit<HistoryItem, "before">): Promise<number> {
    if (expectedVersion !== this.ver) {
      throw Object.assign(new Error(`scene changed (version ${expectedVersion} -> ${this.ver}); read it again and retry`), { code: "conflict" });
    }
    const before = this.doc;
    this.doc = clone(next);
    try {
      if (this.persist) await this.persist(clone(this.doc));
    } catch (err) {
      this.doc = before;   // rollback: nothing changed on failure
      throw Object.assign(new Error(`could not save: ${(err as Error).message}`), { code: "persist_failed" });
    }
    this.past.push({ ...item, before: clone(before) });
    this.future = [];
    this.ver++;
    return this.ver;
  }

  /** Undoes the most recent committed change, whichever client made it. */
  async undo(): Promise<{ undone: HistoryItem } | null> {
    const item = this.past.pop();
    if (!item) return null;
    const current = this.doc;
    this.doc = clone(item.before);
    try {
      if (this.persist) await this.persist(clone(this.doc));
    } catch (err) {
      this.doc = current;
      this.past.push(item);
      throw Object.assign(new Error(`could not save undo: ${(err as Error).message}`), { code: "persist_failed" });
    }
    this.future.push({ ...item, before: current });
    this.ver++;
    return { undone: item };
  }
}

export class ToolRegistry {
  private tools = new Map<string, ToolDef>();
  private log: AuditEntry[] = [];
  private seq = 0;

  constructor(private store: SceneStore, private approve: Approver, private live?: LiveRuntime) {}

  register(tool: ToolDef): void {
    if (this.tools.has(tool.name)) throw new Error(`tool "${tool.name}" is already registered`);
    if (tool.kind === "write" && !tool.plan) throw new Error(`write tool "${tool.name}" needs a plan()`);
    if (tool.kind === "read" && !tool.run) throw new Error(`read tool "${tool.name}" needs a run()`);
    this.tools.set(tool.name, tool);
  }

  /** Tools this client may see. Remote clients see only read tools. */
  list(client: Client): { name: string; kind: Scope }[] {
    return [...this.tools.values()].filter((t) => client.scopes.includes(t.kind)).map((t) => ({ name: t.name, kind: t.kind }));
  }

  audit(): readonly AuditEntry[] { return this.log.slice(); }

  async call(client: Client, name: string, input: unknown): Promise<CallResult> {
    const tool = this.tools.get(name);
    if (!tool) return this.finish(client, name, [], { ok: false, error: { code: "unknown_tool", message: `no tool named ${name}` } });
    if (!client.scopes.includes(tool.kind)) {
      return this.finish(client, name, [], { ok: false, error: { code: "denied", message: `client ${client.id} may not use ${tool.kind} tool ${name}` } });
    }
    let parsed: any;
    try { parsed = tool.parse(input); } catch (err) {
      return this.finish(client, name, [], { ok: false, error: { code: "invalid_input", message: (err as Error).message } });
    }

    if (tool.kind === "read") {
      try {
        const { scene, version } = this.store.read();
        const data = await tool.run!(parsed, { scene, live: this.live });
        return this.finish(client, name, [], { ok: true, data, version });
      } catch (err) {
        return this.finish(client, name, [], { ok: false, error: { code: "failed", message: (err as Error).message } });
      }
    }

    // Write path: plan against the version read now, ask for approval, then commit only if the scene is unchanged.
    const { scene, version } = this.store.read();
    let plan: ReturnType<NonNullable<ToolDef["plan"]>>;
    try { plan = tool.plan!(parsed, scene); } catch (err) {
      return this.finish(client, name, [], { ok: false, error: { code: "invalid_input", message: (err as Error).message } });
    }
    if (!client.autoApprove) {
      const opHash = operationHash(name, parsed, plan.next, version);
      const ok = await this.approve({ client: client.id, tool: name, resources: plan.resources, summary: plan.summary, version, opHash });
      if (!ok) return this.finish(client, name, plan.resources, { ok: false, error: { code: "not_approved", message: `the change to ${plan.resources.join(", ")} was not approved` } });
    }
    try {
      const newVersion = await this.store.commit(plan.next, version, { client: client.id, tool: name, resources: plan.resources });
      return this.finish(client, name, plan.resources, { ok: true, data: { summary: plan.summary }, version: newVersion });
    } catch (err) {
      const code = ((err as any).code ?? "failed") as NonNullable<CallResult["error"]>["code"];
      return this.finish(client, name, plan.resources, { ok: false, error: { code, message: (err as Error).message } });
    }
  }

  /** Undo the last committed change from any client. Recorded in the same history. */
  async undo(client: Client): Promise<CallResult> {
    if (!client.scopes.includes("write")) {
      return this.finish(client, "undo", [], { ok: false, error: { code: "denied", message: "undo needs write access" } });
    }
    try {
      const r = await this.store.undo();
      if (!r) return this.finish(client, "undo", [], { ok: false, error: { code: "failed", message: "nothing to undo" } });
      return this.finish(client, "undo", r.undone.resources, { ok: true, data: { undid: r.undone.tool, by: r.undone.client }, version: this.store.version });
    } catch (err) {
      const code = ((err as any).code ?? "failed") as NonNullable<CallResult["error"]>["code"];
      return this.finish(client, "undo", [], { ok: false, error: { code, message: (err as Error).message } });
    }
  }

  private finish(client: Client, tool: string, resources: string[], r: CallResult): CallResult {
    const entry: AuditEntry = {
      seq: ++this.seq, client: client.id, tool, ok: r.ok, resources, version: this.store.version,
      error: r.error?.message,
    };
    this.log.push(entry);
    if (this.log.length > 1000) this.log.splice(0, this.log.length - 1000);
    return { ...r, version: r.version ?? this.store.version };
  }
}

export function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

/** Stable hash of one operation: the tool, its validated input, the planned scene and the base version. */
export function operationHash(tool: string, input: unknown, next: unknown, version: number): string {
  return createHash("sha256").update(JSON.stringify({ tool, input, next, version })).digest("hex");
}
