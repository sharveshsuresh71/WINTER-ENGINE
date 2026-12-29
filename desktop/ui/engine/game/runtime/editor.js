/** Transactional command history used by the editor UI, importers and AI-assisted scene edits. */
export class CommandHistory {
    constructor(limit = 200) {
        this.limit = limit;
        this.undoStack = [];
        this.redoStack = [];
    }
    execute(command) { command.execute(); this.undoStack.push(command); if (this.undoStack.length > this.limit)
        this.undoStack.shift(); this.redoStack.length = 0; }
    undo() { const c = this.undoStack.pop(); if (!c)
        return false; c.undo(); this.redoStack.push(c); return true; }
    redo() { const c = this.redoStack.pop(); if (!c)
        return false; c.execute(); this.undoStack.push(c); return true; }
    clear() { this.undoStack.length = 0; this.redoStack.length = 0; }
    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }
}
export class ValueCommand {
    constructor(label, read, write, after) {
        this.label = label;
        this.write = write;
        this.after = after;
        this.before = read();
    }
    execute() { this.write(this.after); }
    undo() { this.write(this.before); }
}
export class SelectionModel {
    constructor() {
        this.selected = new Set();
    }
    select(id, additive = false) { if (!additive)
        this.selected.clear(); this.selected.add(id); this.active = id; }
    toggle(id) { if (this.selected.has(id)) {
        this.selected.delete(id);
        if (this.active === id)
            this.active = [...this.selected].at(-1);
    }
    else {
        this.selected.add(id);
        this.active = id;
    } }
    clear() { this.selected.clear(); this.active = undefined; }
    snapshot() { return { entityIds: [...this.selected], activeId: this.active }; }
}
