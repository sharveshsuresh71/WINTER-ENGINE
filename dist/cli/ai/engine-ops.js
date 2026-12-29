// Engine operations on WINTER scene JSON (format "winter-scene" v1). Each op is validated
// with a strict schema and applied to a copy of the scene; the caller writes the result.
// Component shapes match the desktop Tauri scene data model:
//   Name      { value: string }
//   Transform { position: [x,y,z], rotation: [x,y,z,w], scale: [x,y,z] }
//   Body      { motion, shape, halfExtents?, radius?, halfHeight?, mass? }
//   Character { radius, halfHeight, moveSpeed, jumpSpeed }
//   Audio     { asset, volume, looped }
//   Animation { skeleton, clip }
//   Enemy     { speed, detectRange, loseRange, attackRange, attackCooldown, damage, patrolRadius }
import { z } from "../../vendor/zod/index.js";
const Vec3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const Vec4 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]);
const Color = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
export const SceneOpSchema = z.union([
    z.object({ op: z.literal("create_entity"), name: z.string().min(1).max(64) }).strict(),
    z.object({ op: z.literal("delete_entity"), id: z.number().int().nonnegative() }).strict(),
    z.object({ op: z.literal("rename_entity"), id: z.number().int().nonnegative(), name: z.string().min(1).max(64) }).strict(),
    z.object({ op: z.literal("duplicate_entity"), id: z.number().int().nonnegative(), new_name: z.string().min(1).max(64) }).strict(),
    z.object({ op: z.literal("set_transform"), id: z.number().int().nonnegative(), position: Vec3.optional(), scale: Vec3.optional(), rotation: Vec4.optional() }).strict(),
    z.object({ op: z.literal("set_material"), id: z.number().int().nonnegative(), color: Color }).strict(),
    z.object({ op: z.literal("set_component"), id: z.number().int().nonnegative(), component: z.string(), data: z.unknown() }).strict(),
]);
export function applyOps(scene, rawOps) {
    if (scene?.format !== "winter-scene" || scene.version !== 1)
        throw new Error("not a winter-scene v1 document");
    const next = structuredClone(scene);
    for (const raw of rawOps) {
        const op = SceneOpSchema.parse(raw);
        if (op.op === "create_entity") {
            const id = next.entities.reduce((m, e) => Math.max(m, e.id), 0) + 1;
            next.entities.push({
                id,
                components: {
                    Name: { value: op.name },
                    Transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
                },
            });
        }
        else if (op.op === "delete_entity") {
            const before = next.entities.length;
            next.entities = next.entities.filter((e) => e.id !== op.id);
            if (next.entities.length === before)
                throw new Error(`no entity with id ${op.id}`);
        }
        else if (op.op === "rename_entity") {
            const e = findEntity(next, op.id);
            e.components.Name = { value: op.name };
        }
        else if (op.op === "duplicate_entity") {
            const source = findEntity(next, op.id);
            const id = next.entities.reduce((m, e) => Math.max(m, e.id), 0) + 1;
            const dup = structuredClone(source);
            dup.id = id;
            dup.components.Name = { value: op.new_name };
            next.entities.push(dup);
        }
        else if (op.op === "set_transform") {
            const e = findEntity(next, op.id);
            const t = e.components.Transform ??= { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
            if (op.position)
                t.position = [...op.position];
            if (op.scale)
                t.scale = [...op.scale];
            if (op.rotation)
                t.rotation = [...op.rotation];
        }
        else if (op.op === "set_material") {
            const e = findEntity(next, op.id);
            e.components.Material = { color: [...op.color] };
        }
        else {
            const e = findEntity(next, op.id);
            e.components[op.component] = op.data;
        }
    }
    return next;
}
function findEntity(scene, id) {
    const e = scene.entities.find((x) => x.id === id);
    if (!e)
        throw new Error(`no entity with id ${id}`);
    return e;
}
