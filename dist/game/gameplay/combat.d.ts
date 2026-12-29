export interface DamageResult {
    applied: number;
    killed: boolean;
    ignored: boolean;
}
export declare class Health {
    readonly max: number;
    private readonly iframeSeconds;
    private current;
    private invulnerableUntil;
    constructor(max: number, iframeSeconds?: number);
    get value(): number;
    get dead(): boolean;
    /** Damage at time `now` (seconds). Ignored while invulnerable or dead. */
    damage(amount: number, now: number): DamageResult;
    heal(amount: number): void;
    reset(): void;
}
export declare class Cooldown {
    readonly seconds: number;
    private remaining;
    constructor(seconds: number);
    get ready(): boolean;
    tick(dt: number): void;
    /** Start the cooldown if ready. Returns whether the action fired. */
    trigger(): boolean;
}
export type V3 = [number, number, number];
/**
 * Melee test: is the target inside a forward cone in front of the attacker, within reach?
 * `forward` must be a horizontal direction (y ignored); arc is the full cone angle in degrees.
 */
export declare function meleeHit(attacker: {
    position: V3;
    forward: V3;
}, target: {
    position: V3;
    radius: number;
}, reach: number, arcDegrees: number): boolean;
/** Horizontal knockback impulse pushing the target away from the attacker. */
export declare function knockback(attacker: V3, target: V3, force: number): V3;
