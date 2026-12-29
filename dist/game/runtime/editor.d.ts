export interface EditorCommand {
    label: string;
    execute(): void;
    undo(): void;
}
/** Transactional command history used by the editor UI, importers and AI-assisted scene edits. */
export declare class CommandHistory {
    readonly limit: number;
    private undoStack;
    private redoStack;
    constructor(limit?: number);
    execute(command: EditorCommand): void;
    undo(): boolean;
    redo(): boolean;
    clear(): void;
    get canUndo(): boolean;
    get canRedo(): boolean;
}
export declare class ValueCommand<T> implements EditorCommand {
    readonly label: string;
    private read;
    private write;
    private after;
    private before;
    constructor(label: string, read: () => T, write: (value: T) => void, after: T);
    execute(): void;
    undo(): void;
}
export interface EditorSelection {
    entityIds: string[];
    activeId?: string;
}
export declare class SelectionModel {
    private selected;
    private active?;
    select(id: string, additive?: boolean): void;
    toggle(id: string): void;
    clear(): void;
    snapshot(): EditorSelection;
}
