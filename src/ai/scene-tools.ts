// Scene tools for the shared registry. Each write is a plan: it returns the next scene, the resources it
// touches, and a summary for the approval prompt. The live viewport applies the same plans; this file
// has no editor or GPU dependency.
import type { ToolDef, SceneDoc } from "./registry.js";

const num3 = (v: unknown, name: string): [number, number, number] => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new Error(`${name} must be three finite numbers`);
  }
  return [v[0], v[1], v[2]] as [number, number, number];
};
const need = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${name} must be a non-empty string`);
  return v;
};
const findEntity = (scene: SceneDoc, id: number) => {
  const e = scene.entities.find((x) => x.id === id);
  if (!e) throw new Error(`entity ${id} does not exist`);
  return e;
};
const withEntities = (scene: SceneDoc, change: (s: SceneDoc) => void): SceneDoc => {
  const next = JSON.parse(JSON.stringify(scene)) as SceneDoc;
  change(next);
  return next;
};

export const readScene: ToolDef = {
  name: "scene_read",
  kind: "read",
  parse: (i) => { if (i && typeof i === "object" && Object.keys(i as object).length) throw new Error("scene_read takes no arguments"); return {}; },
  run: (_i, ctx) => ({ entities: ctx.scene.entities.map((e) => ({ id: e.id, name: e.name, parent: e.parent })) }),
};

export const inspectEntity: ToolDef = {
  name: "entity_inspect",
  kind: "read",
  parse: (i: any) => { if (!Number.isInteger(i?.id)) throw new Error("id must be an integer"); return { id: i.id as number }; },
  run: ({ id }, ctx) => findEntity(ctx.scene, id),
};

export const runtimeInspect: ToolDef = {
  name: "runtime_inspect",
  kind: "read",
  parse: () => ({}),
  run: (_i, ctx) => {
    if (!ctx.live) throw new Error("no live runtime is attached to this session");
    return { entities: ctx.live.entities() };
  },
};

export const createEntity: ToolDef = {
  name: "entity_create",
  kind: "write",
  parse: (i: any) => ({
    name: need(i?.name, "name"),
    parent: i?.parent === undefined || i?.parent === null ? null : (Number.isInteger(i.parent) ? i.parent : (() => { throw new Error("parent must be an integer id or null"); })()),
    position: i?.position === undefined ? [0, 0, 0] : num3(i.position, "position"),
  }),
  plan: (p, scene) => {
    if (p.parent !== null) findEntity(scene, p.parent);
    const id = scene.nextId;
    const next = withEntities(scene, (s) => {
      s.entities.push({ id, name: p.name, parent: p.parent, transform: { position: p.position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: {} });
      s.nextId = id + 1;
    });
    return { next, resources: [`entity:${id}`], summary: `create entity "${p.name}" (id ${id})` };
  },
};

export const setTransform: ToolDef = {
  name: "entity_set_transform",
  kind: "write",
  parse: (i: any) => ({
    id: Number.isInteger(i?.id) ? i.id as number : (() => { throw new Error("id must be an integer"); })(),
    position: i?.position === undefined ? undefined : num3(i.position, "position"),
    scale: i?.scale === undefined ? undefined : num3(i.scale, "scale"),
  }),
  plan: (p, scene) => {
    findEntity(scene, p.id);
    const next = withEntities(scene, (s) => {
      const e = findEntity(s, p.id);
      if (p.position) e.transform.position = p.position;
      if (p.scale) e.transform.scale = p.scale;
    });
    return { next, resources: [`entity:${p.id}`], summary: `move or scale entity ${p.id}` };
  },
};

/** Sets one component's data (Material, RigidBody, Animation, or any named component). */
export const setComponent: ToolDef = {
  name: "entity_set_component",
  kind: "write",
  parse: (i: any) => ({
    id: Number.isInteger(i?.id) ? i.id as number : (() => { throw new Error("id must be an integer"); })(),
    type: need(i?.type, "type"),
    data: i?.data && typeof i.data === "object" && !Array.isArray(i.data) ? i.data as Record<string, unknown> : (() => { throw new Error("data must be an object"); })(),
  }),
  plan: (p, scene) => {
    findEntity(scene, p.id);
    const next = withEntities(scene, (s) => { findEntity(s, p.id).components[p.type] = p.data; });
    return { next, resources: [`entity:${p.id}`, `component:${p.type}`], summary: `set ${p.type} on entity ${p.id}` };
  },
};

export const setPhysics: ToolDef = {
  name: "entity_set_physics",
  kind: "write",
  parse: (i: any) => {
    const shapes = ["box", "sphere", "capsule"];
    if (!shapes.includes(i?.shape)) throw new Error(`shape must be one of ${shapes.join(", ")}`);
    if (typeof i?.dynamic !== "boolean") throw new Error("dynamic must be true or false");
    if (i?.mass !== undefined && !(typeof i.mass === "number" && i.mass > 0)) throw new Error("mass must be a positive number");
    return { id: Number.isInteger(i.id) ? i.id as number : (() => { throw new Error("id must be an integer"); })(), shape: i.shape as string, dynamic: i.dynamic as boolean, mass: (i.mass as number | undefined) ?? 1 };
  },
  plan: (p, scene) => {
    findEntity(scene, p.id);
    const next = withEntities(scene, (s) => { findEntity(s, p.id).components.RigidBody = { shape: p.shape, dynamic: p.dynamic, mass: p.mass }; });
    return { next, resources: [`entity:${p.id}`, "component:RigidBody"], summary: `physics on entity ${p.id}: ${p.shape}, ${p.dynamic ? "dynamic" : "static"}` };
  },
};

export const setAnimation: ToolDef = {
  name: "entity_set_animation",
  kind: "write",
  parse: (i: any) => ({
    id: Number.isInteger(i?.id) ? i.id as number : (() => { throw new Error("id must be an integer"); })(),
    clip: need(i?.clip, "clip"),
    loop: i?.loop === undefined ? true : (typeof i.loop === "boolean" ? i.loop : (() => { throw new Error("loop must be true or false"); })()),
  }),
  plan: (p, scene) => {
    findEntity(scene, p.id);
    const next = withEntities(scene, (s) => { findEntity(s, p.id).components.Animation = { clip: p.clip, loop: p.loop }; });
    return { next, resources: [`entity:${p.id}`, "component:Animation"], summary: `animation "${p.clip}" on entity ${p.id}` };
  },
};

export const placeAsset: ToolDef = {
  name: "asset_place",
  kind: "write",
  parse: (i: any) => {
    const path = need(i?.path, "path");
    if (/^[a-zA-Z]:|^\/|\.\.|\\/.test(path)) throw new Error("asset path must be project-relative with forward slashes");
    const ext = path.split(".").pop()?.toLowerCase();
    if (!["glb", "gltf", "png", "jpg", "jpeg", "ogg", "wav"].includes(ext ?? "")) throw new Error(`unsupported asset type .${ext}`);
    return { path, name: need(i?.name ?? path.split("/").pop(), "name"), position: i?.position === undefined ? [0, 0, 0] : num3(i.position, "position") };
  },
  plan: (p, scene) => {
    const id = scene.nextId;
    const ext = p.path.split(".").pop()!.toLowerCase();
    const comp = ["glb", "gltf"].includes(ext) ? { mesh: p.path } : ["ogg", "wav"].includes(ext) ? { audio: p.path } : { texture: p.path };
    const next = withEntities(scene, (s) => {
      s.entities.push({ id, name: p.name, parent: null, transform: { position: p.position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: comp });
      s.nextId = id + 1;
    });
    return { next, resources: [`entity:${id}`, `asset:${p.path}`], summary: `place ${p.path} as entity ${id}` };
  },
};

export const sceneTools: ToolDef[] = [readScene, inspectEntity, runtimeInspect, createEntity, setTransform, setComponent, setPhysics, setAnimation, placeAsset];
