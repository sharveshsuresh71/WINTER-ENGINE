const clone = (value) => JSON.parse(JSON.stringify(value));
/** Validates authoring documents before preview, save, or game export. */
export function validateUiDocument(value) {
    const issues = [];
    if (!value || typeof value !== "object")
        return [{ path: "$", message: "document must be an object" }];
    const doc = value;
    if (doc.version !== 1)
        issues.push({ path: "version", message: "unsupported UI document version" });
    if (typeof doc.name !== "string" || !doc.name.trim())
        issues.push({ path: "name", message: "name is required" });
    if (!doc.root || typeof doc.root !== "object")
        issues.push({ path: "root", message: "root node is required" });
    const ids = new Set();
    const walk = (node, path) => {
        if (!node || typeof node !== "object") {
            issues.push({ path, message: "node must be an object" });
            return;
        }
        const n = node;
        if (typeof n.id !== "string" || !n.id.trim())
            issues.push({ path: `${path}.id`, message: "id is required" });
        else if (ids.has(n.id))
            issues.push({ path: `${path}.id`, message: `duplicate id: ${n.id}` });
        else
            ids.add(n.id);
        if (!["panel", "button", "label", "image", "input"].includes(n.kind))
            issues.push({ path: `${path}.kind`, message: "unsupported UI node kind" });
        for (const key of ["x", "y", "w", "h", "gap", "padding"])
            if (n[key] !== undefined && (!Number.isFinite(n[key]) || (key === "w" || key === "h") && n[key] < 0))
                issues.push({ path: `${path}.${key}`, message: "must be a finite non-negative size" });
        if (n.children !== undefined && !Array.isArray(n.children))
            issues.push({ path: `${path}.children`, message: "children must be an array" });
        else
            (n.children ?? []).forEach((child, i) => walk(child, `${path}.children[${i}]`));
    };
    if (doc.root)
        walk(doc.root, "root");
    return issues;
}
/** Small editor-facing document model with atomic edits and undo/redo. */
export class UiAuthoringDocument {
    constructor(current) {
        this.current = current;
        this.undoStack = [];
        this.redoStack = [];
        const issues = validateUiDocument(current);
        if (issues.length)
            throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
        this.current = clone(current);
    }
    snapshot() { return clone(this.current); }
    canUndo() { return this.undoStack.length > 0; }
    canRedo() { return this.redoStack.length > 0; }
    commit(next) {
        const candidate = { ...this.current, root: next };
        const issues = validateUiDocument(candidate);
        if (issues.length)
            throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
        this.undoStack.push(clone(this.current.root));
        this.redoStack = [];
        this.current.root = clone(next);
    }
    update(id, patch) {
        let found = false;
        const visit = (n) => {
            if (n.id === id) {
                found = true;
                return { ...n, ...clone(patch), id: n.id };
            }
            return { ...n, children: n.children?.map(visit) };
        };
        const next = visit(this.current.root);
        if (!found)
            throw new Error(`UI node not found: ${id}`);
        this.commit(next);
    }
    add(parentId, node) {
        let found = false;
        const visit = (n) => {
            if (n.id === parentId) {
                found = true;
                return { ...n, children: [...(n.children ?? []), clone(node)] };
            }
            return { ...n, children: n.children?.map(visit) };
        };
        const next = visit(this.current.root);
        if (!found)
            throw new Error(`UI parent not found: ${parentId}`);
        this.commit(next);
    }
    remove(id) {
        if (this.current.root.id === id)
            throw new Error("cannot remove the document root");
        let found = false;
        const visit = (n) => ({ ...n, children: (n.children ?? []).filter(c => { if (c.id === id) {
                found = true;
                return false;
            } return true; }).map(visit) });
        const next = visit(this.current.root);
        if (!found)
            throw new Error(`UI node not found: ${id}`);
        this.commit(next);
    }
    undo() { const prev = this.undoStack.pop(); if (!prev)
        return false; this.redoStack.push(clone(this.current.root)); this.current.root = prev; return true; }
    redo() { const next = this.redoStack.pop(); if (!next)
        return false; this.undoStack.push(clone(this.current.root)); this.current.root = next; return true; }
    exportJson() { return JSON.stringify(this.current, null, 2); }
    static importJson(json) {
        const value = JSON.parse(json);
        const issues = validateUiDocument(value);
        if (issues.length)
            throw new Error(issues.map(x => `${x.path}: ${x.message}`).join("; "));
        return new UiAuthoringDocument(value);
    }
}
