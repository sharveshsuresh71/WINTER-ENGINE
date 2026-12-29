/** Dialogue/event runtime (from DSM). Godot editor integration is not part of this module. */
export type DialogueEvent = {
    type: 'line';
    speaker?: string;
    text: string;
} | {
    type: 'choice';
    prompt?: string;
    options: {
        id: string;
        text: string;
        next: string;
    }[];
} | {
    type: 'wait';
    milliseconds: number;
} | {
    type: 'end';
};
export interface DialogueNode {
    id: string;
    events: DialogueEvent[];
    next?: string;
}
export declare class DialogueRuntime {
    private nodes;
    private cursor;
    private current?;
    private ended;
    constructor(nodes: DialogueNode[], startId: string);
    private jump;
    /** Returns the next event; follows `next` links; yields `end` once the graph runs out. */
    next(): DialogueEvent | undefined;
    choose(optionId: string): void;
    get isEnded(): boolean;
}
