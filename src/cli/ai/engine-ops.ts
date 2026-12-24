// Engine operations on WINTER scene JSON (format "winter-scene" v1). Each op is validated
// with a strict schema and applied to a copy of the scene; the caller writes the result.
// Component shapes used here are the ones this module defines:
//   Name      { value: string }
//   Transform { position: [x,y,z], scale: [x,y,z] }
//   Material  { color: [r,g,b] }  (each 0..1)
import { z } from "../../vendor/zod/index.js";
import type { Scene, SceneEntity } from "../../core/scene.js";

const Vec3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const Color = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

export const SceneOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create_entity"), name: z.string().min(1).max(64) }).strict(),
  z.object({ op: z.literal("set_transform"), id: z.number().int().nonnegative(), position: Vec3.optional(), scale: Vec3.optional() }).strict(),
  z.object({ op: z.literal("set_material"), id: z.number().int().nonnegative(), color: Color }).strict(),
]);
export type SceneOpT = z.infer<typeof SceneOp>;

export function applyOps(scene: Scene, rawOps: unknown[]): Scene {
  if (scene?.format !== "winter-scene" || scene.version !== 1) throw new Error("not a winter-scene v1 document");
  const next: Scene = structuredClone(scene);
  for (const raw of rawOps) {
    const op = SceneOp.parse(raw);
    if (op.op === "create_entity") {
      const id = next.entities.reduce((m, e) => Math.max(m, e.id), 0) + 1;
      next.entities.push({
        id,
        components: {
          Name: { value: op.name },
          Transform: { position: [0, 0, 0], scale: [1, 1, 1] },
        },
      });
    } else {
      const e = findEntity(next, op.id);
      if (op.op === "set_transform") {
        const t = (e.components.Transform ??= { position: [0, 0, 0], scale: [1, 1, 1] }) as { position: number[]; scale: number[] };
        if (op.position) t.position = [...op.position];
        if (op.scale) t.scale = [...op.scale];
      } else {
        e.components.Material = { color: [...op.color] };
      }
    }
  }
  return next;
}

function findEntity(scene: Scene, id: number): SceneEntity {
  const e = scene.entities.find((x) => x.id === id);
  if (!e) throw new Error(`no entity with id ${id}`);
  return e;
}
