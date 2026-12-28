// Durable transaction journal and persistent audit log. Append-only JSON lines, each line fsynced.
// A write is recorded as "begin" before the scene file changes and as "commit" or "abort" after.
// On startup, any "begin" without a matching end is an interrupted write that the host must report.
import { promises as fs } from "node:fs";
import { join } from "node:path";

export interface JournalEntry {
  kind: "begin" | "commit" | "abort" | "undo";
  txn: string;
  client: string;
  tool: string;
  version: number;
  opHash: string;
  time: number;
}

export interface AuditRecord {
  seq: number;
  time: number;
  client: string;
  tool: string;
  ok: boolean;
  version: number;
  opHash?: string;
  error?: string;
}

export class Journal {
  private constructor(private readonly dir: string) {}

  static async open(dir: string): Promise<Journal> {
    await fs.mkdir(dir, { recursive: true });
    return new Journal(dir);
  }

  private get journalFile(): string { return join(this.dir, "journal.jsonl"); }
  private get auditFile(): string { return join(this.dir, "audit.jsonl"); }

  /** Appends one line and flushes it to disk before returning. */
  private async append(file: string, record: unknown): Promise<void> {
    const handle = await fs.open(file, "a");
    try {
      await handle.writeFile(JSON.stringify(record) + "\n", "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async begin(e: Omit<JournalEntry, "kind" | "time">): Promise<void> {
    await this.append(this.journalFile, { ...e, kind: "begin", time: Date.now() });
  }

  async end(kind: "commit" | "abort", txn: string): Promise<void> {
    await this.append(this.journalFile, { kind, txn, time: Date.now() });
  }

  async audit(record: Omit<AuditRecord, "time">): Promise<void> {
    await this.append(this.auditFile, { ...record, time: Date.now() });
  }

  /** Reads the journal and returns writes that began but never committed or aborted. */
  async interrupted(): Promise<JournalEntry[]> {
    const lines = await readLines(this.journalFile);
    const open = new Map<string, JournalEntry>();
    for (const line of lines) {
      const e = parseLine(line);
      if (!e) continue;
      if (e.kind === "begin") open.set(e.txn, e as JournalEntry);
      else if (e.kind === "commit" || e.kind === "abort") open.delete(e.txn);
    }
    return [...open.values()];
  }

  async auditLog(): Promise<AuditRecord[]> {
    return (await readLines(this.auditFile)).map(parseLine).filter((r): r is AuditRecord => !!r);
  }

  /** Marks every interrupted write as aborted, after the host has reported them and restored the scene. */
  async resolveInterrupted(): Promise<number> {
    const pending = await this.interrupted();
    for (const e of pending) await this.end("abort", e.txn);
    return pending.length;
  }
}

async function readLines(file: string): Promise<string[]> {
  try {
    const text = await fs.readFile(file, "utf8");
    return text.split("\n").filter((l) => l.length > 0);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** A torn last line (a crash mid-write) is ignored, not fatal. Every complete line before it still counts. */
function parseLine(line: string): any | null {
  try { return JSON.parse(line); } catch { return null; }
}
