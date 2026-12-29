export type MotorVec3 = [number, number, number];
export interface GroundHit {
    point: MotorVec3;
    normal: MotorVec3;
    distance: number;
}
export interface CharacterMotorOptions {
    radius: number;
    height: number;
    maxSlopeDegrees?: number;
    stepHeight?: number;
    snapDistance?: number;
}
export interface MotorQuery {
    sweep(from: MotorVec3, to: MotorVec3, radius: number, height: number): {
        fraction: number;
        normal: MotorVec3;
    } | null;
    ground(origin: MotorVec3, distance: number): GroundHit | null;
}
export interface MotorResult {
    position: MotorVec3;
    grounded: boolean;
    groundNormal: MotorVec3;
    blocked: boolean;
}
/** Kinematic capsule motor. Query adapter must ignore the controlled character in its collision filters. */
export declare class CharacterMotor {
    readonly options: CharacterMotorOptions;
    readonly maxSlopeCos: number;
    constructor(options: CharacterMotorOptions);
    move(position: MotorVec3, displacement: MotorVec3, query: MotorQuery, allowSnap?: boolean): MotorResult;
}
