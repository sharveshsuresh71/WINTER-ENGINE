export type Axis = "lookX" | "lookY" | "moveX" | "moveY";
export interface Binding {
    keys?: string[];
    pad?: {
        axis?: Axis;
        sign?: number;
        button?: number;
    };
}
export declare class InputState {
    keys: Set<string>;
    buttons: Set<number>;
    axes: Record<Axis, number>;
    pressed: Set<string>;
    bindings: Record<string, Binding>;
    keyDown(code: string): void;
    keyUp(code: string): void;
    setGamepad(buttons: boolean[], axes: number[]): void;
    addLook(dx: number, dy: number): void;
    down(action: string): boolean;
    /** Analogue move vector in [-1,1]^2, keyboard or stick. */
    move(): [number, number];
    justPressed(action: string): boolean;
    endTick(): void;
}
