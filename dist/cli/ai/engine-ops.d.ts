import { z } from "../../vendor/zod/index.js";
import type { Scene } from "../../core/scene.js";
export declare const SceneOpSchema: z.ZodUnion<readonly [z.ZodObject<{
    op: z.ZodLiteral<"create_entity">;
    name: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"delete_entity">;
    id: z.ZodNumber;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"rename_entity">;
    id: z.ZodNumber;
    name: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"duplicate_entity">;
    id: z.ZodNumber;
    new_name: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"set_transform">;
    id: z.ZodNumber;
    position: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>>;
    scale: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>>;
    rotation: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber, z.ZodNumber], null>>;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"set_material">;
    id: z.ZodNumber;
    color: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
}, z.core.$strict>, z.ZodObject<{
    op: z.ZodLiteral<"set_component">;
    id: z.ZodNumber;
    component: z.ZodString;
    data: z.ZodUnknown;
}, z.core.$strict>]>;
export type SceneOp = z.infer<typeof SceneOpSchema>;
export declare function applyOps(scene: Scene, rawOps: unknown[]): Scene;
