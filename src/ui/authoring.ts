import type { UiNode } from "./ui.js";

export interface UiDocument { version: 1; name: string; root: UiNode; }
export interface UiDocumentIssue { path: string; message: string; }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Validates authoring documents before preview, save, or game export. */
export function validateUiDocument(value: unknown): UiDocumentIssue[] {
  const issues: UiDocumentIssue[] = [];
  if (!value || typeof value !== "object") return [{ path: "$", message: "document must be an object" }];
  const doc = value as Partial<UiDocument>;
  if (doc.version !== 1) issues.push({ path: "version", message: "unsupported UI document version" });
  if (typeof doc.name !== "string" || !doc.name.trim()) issues.push({ path: "name", message: "name is required" });
  if (!doc.root || typeof doc.root !== "object") issues.push({ path: "root", message: "root node is required" });
  const ids = new Set<string>();
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== "object") { issues.push({ path, message: "node must be an object" }); return; }
    const n = node as UiNode;
    if (typeof n.id !== "string" || !n.id.trim()) issues.push({ path: `${path}.id`, message: "id is required" });
    else if (ids.has(n.id)) issues.push({ path: `${path}.id`, message: `duplicate id: ${n.id}` }); else ids.add(n.id);
    if (!["panel", "button", "label", "image", "input"].includes(n.kind)) issues.push({ path: `${path}.kind`, message: "unsupported UI node kind" });
    for (const key of ["x", "y", "w", "h", "gap", "padding"] as const) if (n[key] !== undefined && (!Number.isFinite(n[key]) || (key === "w" || key === "h") && n[key]! < 0)) issues.push({ path: `${path}.${key}`, message: "must be a finite non-negative size" });
    if (n.children !== undefined && !Array.isArray(n.children)) issues.push({ path: `${path}.children`, message: "children must be an array" });
    else (n.children ?? []).forEach((child, i) => walk(child, `${path}.children[${i}]`));
  };
  if (doc.root) walk(doc.root, "root");
  return issues;
}

/** Small editor-facing document model with atomic edits and undo/redo. */
export class UiAuthoringDocument {
  private undoStack: UiNode[][] = [];
  private redoStack: UiNode[][] = [];
  constructor(private current: UiDocument) {
    const issues = validateUiDocument(current);
    if (issues.length) throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
    this.current = clone(current);
  }
  snapshot(): UiDocument { return clone(this.current); }
  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }
  private commit(next: UiNode): void {
    const candidate = { ...this.current, root: next };
    const issues = validateUiDocument(candidate);
    if (issues.length) throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
    this.undoStack.push(clone(this.current.root)); this.redoStack = []; this.current.root = clone(next);
  }
  update(id: string, patch: Partial<UiNode>): void {
    let found = false;
    const visit = (n: UiNode): UiNode => {
      if (n.id === id) { found = true; return { ...n, ...clone(patch), id: n.id }; }
      return { ...n, children: n.children?.map(visit) };
    };
    const next = visit(this.current.root); if (!found) throw new Error(`UI node not found: ${id}`); this.commit(next);
  }
  add(parentId: string, node: UiNode): void {
    let found = false;
    const visit = (n: UiNode): UiNode => {
      if (n.id === parentId) { found = true; return { ...n, children: [...(n.children ?? []), clone(node)] }; }
      return { ...n, children: n.children?.map(visit) };
    };
    const next = visit(this.current.root); if (!found) throw new Error(`UI parent not found: ${parentId}`); this.commit(next);
  }
  remove(id: string): void {
    if (this.current.root.id === id) throw new Error("cannot remove the document root");
    let found = false;
    const visit = (n: UiNode): UiNode => ({ ...n, children: (n.children ?? []).filter(c => { if (c.id === id) { found = true; return false; } return true; }).map(visit) });
    const next = visit(this.current.root); if (!found) throw new Error(`UI node not found: ${id}`); this.commit(next);
  }
  undo(): boolean { const prev = this.undoStack.pop(); if (!prev) return false; this.redoStack.push(clone(this.current.root)); this.current.root = prev; return true; }
  redo(): boolean { const next = this.redoStack.pop(); if (!next) return false; this.undoStack.push(clone(this.current.root)); this.current.root = next; return true; }
  exportJson(): string { return JSON.stringify(this.current, null, 2); }
  static importJson(json: string): UiAuthoringDocument {
    const value: unknown = JSON.parse(json); const issues = validateUiDocument(value);
    if (issues.length) throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
    return new UiAuthoringDocument(value as UiDocument);
  }
}
