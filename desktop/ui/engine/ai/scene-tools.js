const num3 = (v, name) => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
        throw new Error(`${name} must be three finite numbers`);
    }
    return [v[0], v[1], v[2]];
};
const need = (v, name) => {
    if (typeof v !== "string" || !v.trim())
        throw new Error(`${name} must be a non-empty string`);
    return v;
};
const findEntity = (scene, id) => {
    const e = scene.entities.find((x) => x.id === id);
    if (!e)
        throw new Error(`entity ${id} does not exist`);
    return e;
};
const withEntities = (scene, change) => {
    const next = JSON.parse(JSON.stringify(scene));
    change(next);
    return next;
};
// The project scene stores components as TOP-LEVEL entity fields, validated by
// desktop-electron/backend/project.cjs. These validators mirror it so a tool can never plan a scene
// the backend would then refuse on save, or one the engine would silently ignore.
const DISPLAY_TEXTURE_EXTS = ["png", "jpg", "jpeg", "webp"];
/** A project-relative path under assets/ with one of the given extensions. */
function assetPath(v, exts, name) {
    if (typeof v !== "string" || !v.startsWith("assets/") || v.includes("..")) {
        throw new Error(`${name} must be a project-relative path under assets/`);
    }
    const ext = v.split(".").pop()?.toLowerCase();
    if (!exts.includes(ext ?? ""))
        throw new Error(`${name} must end in .${exts.join(", .")}`);
    return v;
}
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isPositive = (v) => isNum(v) && v > 0;
const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => isNum(n));
/** The fields the backend recognises on an entity. An unknown field is refused, not written. */
const SCENE_FIELDS = ["mesh", "texture", "material", "body", "character", "terrain", "animation", "constraint", "audio", "enemy"];
/** Builds a `body` value exactly as project.cjs validatePhysics expects it. */
function makeBody(i) {
    const shapes = ["box", "sphere", "capsule"];
    if (!shapes.includes(i?.shape))
        throw new Error(`shape must be one of ${shapes.join(", ")}`);
    let motion;
    if (i?.motion !== undefined) {
        if (!["static", "dynamic", "kinematic"].includes(i.motion))
            throw new Error("motion must be static, dynamic or kinematic");
        motion = i.motion;
    }
    else {
        if (typeof i?.dynamic !== "boolean")
            throw new Error("dynamic must be true or false");
        motion = i.dynamic ? "dynamic" : "static";
    }
    const mass = i?.mass ?? 1;
    if (!(isNum(mass) && mass > 0))
        throw new Error("mass must be a positive number");
    const body = { motion, shape: i.shape, mass };
    if (i.shape === "box") {
        if (!(isVec3(i.halfExtents) && i.halfExtents.every((x) => x > 0)))
            throw new Error("box needs three positive halfExtents");
        body.halfExtents = [...i.halfExtents];
    }
    else if (i.shape === "sphere") {
        if (!isPositive(i?.radius))
            throw new Error("sphere needs a positive radius");
        body.radius = i.radius;
    }
    else {
        if (!isPositive(i?.radius))
            throw new Error("capsule needs a positive radius");
        if (!isNum(i?.halfHeight) || i.halfHeight < 0)
            throw new Error("capsule needs a halfHeight >= 0");
        body.radius = i.radius;
        body.halfHeight = i.halfHeight;
    }
    return body;
}
export const readScene = {
    name: "scene_read",
    kind: "read",
    parse: (i) => { if (i && typeof i === "object" && Object.keys(i).length)
        throw new Error("scene_read takes no arguments"); return {}; },
    run: (_i, ctx) => ({ entities: ctx.scene.entities.map((e) => ({ id: e.id, name: e.name, parent: e.parent })) }),
};
export const inspectEntity = {
    name: "entity_inspect",
    kind: "read",
    parse: (i) => { if (!Number.isInteger(i?.id))
        throw new Error("id must be an integer"); return { id: i.id }; },
    run: ({ id }, ctx) => findEntity(ctx.scene, id),
};
export const runtimeInspect = {
    name: "runtime_inspect",
    kind: "read",
    parse: () => ({}),
    run: (_i, ctx) => {
        if (!ctx.live)
            throw new Error("no live runtime is attached to this session");
        return { entities: ctx.live.entities() };
    },
};
export const createEntity = {
    name: "entity_create",
    kind: "write",
    parse: (i) => ({
        name: need(i?.name, "name"),
        parent: i?.parent === undefined || i?.parent === null ? null : (Number.isInteger(i.parent) ? i.parent : (() => { throw new Error("parent must be an integer id or null"); })()),
        position: i?.position === undefined ? [0, 0, 0] : num3(i.position, "position"),
    }),
    plan: (p, scene) => {
        if (p.parent !== null)
            findEntity(scene, p.parent);
        const id = scene.nextId;
        const next = withEntities(scene, (s) => {
            s.entities.push({ id, name: p.name, parent: p.parent, transform: { position: p.position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
            s.nextId = id + 1;
        });
        return { next, resources: [`entity:${id}`], summary: `create entity "${p.name}" (id ${id})` };
    },
};
export const setTransform = {
    name: "entity_set_transform",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        position: i?.position === undefined ? undefined : num3(i.position, "position"),
        scale: i?.scale === undefined ? undefined : num3(i.scale, "scale"),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        const next = withEntities(scene, (s) => {
            const e = findEntity(s, p.id);
            if (p.position)
                e.transform.position = p.position;
            if (p.scale)
                e.transform.scale = p.scale;
        });
        return { next, resources: [`entity:${p.id}`], summary: `move or scale entity ${p.id}` };
    },
};
/**
 * Sets one component. The field must be one the backend recognises and is written as a TOP-LEVEL
 * entity field, then validated by the same rules the backend applies on save. Writing an unknown
 * field is refused: earlier versions stored everything under `components`, which no engine code or
 * backend validator reads, so every AI edit was silently discarded.
 */
export const setComponent = {
    name: "entity_set_component",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        type: need(i?.type, "type"),
        data: i?.data && typeof i.data === "object" && !Array.isArray(i.data) ? i.data : (() => { throw new Error("data must be an object"); })(),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        // Accept the field name in any case: AI clients write "Material", "RigidBody" and "Animation"
        // naturally, and the canonical field is the lower-case name the backend validates.
        const field = SCENE_FIELDS.find((f) => f.toLowerCase() === String(p.type).toLowerCase());
        if (!field) {
            throw new Error(`unknown component "${p.type}"; the scene schema accepts ${SCENE_FIELDS.join(", ")}`);
        }
        const next = withEntities(scene, (s) => {
            const e = findEntity(s, p.id);
            switch (field) {
                case "mesh":
                    e.mesh = assetPath(p.data.path ?? p.data, ["glb", "gltf"], "mesh");
                    break;
                case "texture":
                    e.texture = assetPath(p.data.path ?? p.data, DISPLAY_TEXTURE_EXTS, "texture");
                    break;
                case "material":
                    e.material = materialValue(e.material, p.data);
                    break;
                case "body":
                    e.body = makeBody(p.data);
                    break;
                case "character":
                    e.character = characterValue(e.character, p.data);
                    break;
                case "terrain":
                    e.terrain = terrainValue(p.data);
                    break;
                case "animation":
                    e.animation = animationValue(e, p.data);
                    break;
                default: e[field] = p.data;
            }
        });
        return { next, resources: [`entity:${p.id}`, `field:${field}`], summary: `set ${field} on entity ${p.id}` };
    },
};
const materialDefaults = { color: [1, 1, 1], metallic: 0, roughness: 1, emissive: [0, 0, 0] };
/** Mirrors environment.cjs normalizeMaterial: color 0..1, metallic 0..1, roughness 0..1, emissive 0..10. */
function materialValue(current, data) {
    const merged = {
        color: data.color ?? current?.color ?? materialDefaults.color,
        metallic: data.metallic ?? current?.metallic ?? materialDefaults.metallic,
        roughness: data.roughness ?? current?.roughness ?? materialDefaults.roughness,
        emissive: data.emissive ?? current?.emissive ?? materialDefaults.emissive,
    };
    if (!isVec3(merged.color))
        throw new Error("material color must be three numbers");
    if (!merged.color.every((c) => c >= 0 && c <= 1))
        throw new Error("material color channels must be between 0 and 1");
    if (!isVec3(merged.emissive))
        throw new Error("material emissive must be three numbers");
    if (!merged.emissive.every((c) => c >= 0 && c <= 10))
        throw new Error("material emissive channels must be between 0 and 10");
    if (!isNum(merged.metallic) || merged.metallic < 0 || merged.metallic > 1)
        throw new Error("metallic must be between 0 and 1");
    if (!isNum(merged.roughness) || merged.roughness < 0 || merged.roughness > 1)
        throw new Error("roughness must be between 0 and 1");
    return { color: [...merged.color], metallic: merged.metallic, roughness: merged.roughness, emissive: [...merged.emissive] };
}
function characterValue(current, data) {
    const next = {
        radius: data.radius ?? current?.radius,
        halfHeight: data.halfHeight ?? current?.halfHeight,
        moveSpeed: data.moveSpeed ?? current?.moveSpeed,
        jumpSpeed: data.jumpSpeed ?? current?.jumpSpeed,
    };
    if (!isPositive(next.radius))
        throw new Error("character needs a positive radius");
    if (!isNum(next.halfHeight) || next.halfHeight < 0)
        throw new Error("character needs a halfHeight >= 0");
    if (!isPositive(next.moveSpeed))
        throw new Error("character moveSpeed must be positive");
    if (!isPositive(next.jumpSpeed))
        throw new Error("character jumpSpeed must be positive");
    return next;
}
/** Mirrors project.cjs validateTerrain. */
function terrainValue(data) {
    const { size, resolution, height, seed } = data ?? {};
    if (!(Array.isArray(size) && size.length === 2 && size.every((v) => isNum(v))))
        throw new Error("terrain size must be two finite numbers");
    if (!size.every((v) => v > 0 && v <= 10000))
        throw new Error("terrain size must be above 0 and at most 10000 metres");
    if (!(Number.isInteger(resolution) && resolution >= 2 && resolution <= 256))
        throw new Error("terrain resolution must be between 2 and 256");
    if (!isNum(height) || height <= 0 || height > 1000)
        throw new Error("terrain height must be above 0 and at most 1000 metres");
    const terrain = { size: [...size], resolution, height };
    if (seed !== undefined) {
        if (!isNum(seed))
            throw new Error("terrain seed must be a number");
        terrain.seed = seed;
    }
    return terrain;
}
/**
 * Mirrors project.cjs validateAnimation: BOTH a skeleton and a clip, each an assets/*.ozz path, and
 * the entity must already have a mesh. An earlier version wrote only `{ clip, loop }` under
 * `components`, which the backend refused and nothing ever played.
 */
function animationValue(e, data) {
    const skeleton = assetPath(data?.skeleton, ["ozz"], "skeleton");
    const clip = assetPath(data?.clip, ["ozz"], "clip");
    if (!e.mesh)
        throw new Error("an animation needs a mesh on the same entity");
    return { skeleton, clip };
}
export const setMaterial = {
    name: "entity_set_material",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        data: i && typeof i === "object" && !Array.isArray(i) ? i.data ?? i : (() => { throw new Error("material data must be an object"); })(),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        const next = withEntities(scene, (s) => {
            const t = findEntity(s, p.id);
            t.material = materialValue(t.material, p.data);
        });
        return { next, resources: [`entity:${p.id}`, "field:material"], summary: `material on entity ${p.id}` };
    },
};
export const setTerrain = {
    name: "entity_set_terrain",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        data: i?.data && typeof i.data === "object" && !Array.isArray(i.data) ? i.data : (() => { throw new Error("terrain data must be an object"); })(),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        const next = withEntities(scene, (s) => {
            const t = findEntity(s, p.id);
            t.terrain = terrainValue(p.data);
        });
        return { next, resources: [`entity:${p.id}`, "field:terrain"], summary: `terrain on entity ${p.id}` };
    },
};
export const setCharacter = {
    name: "entity_set_character",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        data: i?.data && typeof i.data === "object" && !Array.isArray(i.data) ? i.data : (() => { throw new Error("character data must be an object"); })(),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        const next = withEntities(scene, (s) => {
            const t = findEntity(s, p.id);
            t.character = characterValue(t.character, p.data);
        });
        return { next, resources: [`entity:${p.id}`, "field:character"], summary: `character on entity ${p.id}` };
    },
};
export const setPhysics = {
    name: "entity_set_physics",
    kind: "write",
    parse: (i) => {
        // The shape NAME is checked here, before the entity is looked up: a caller that asks for a
        // "cube" should be told the shape is wrong, not that entity 1 is missing.
        const shapes = ["box", "sphere", "capsule"];
        if (!shapes.includes(i?.shape))
            throw new Error(`shape must be one of ${shapes.join(", ")}`);
        if (i?.motion !== undefined) {
            if (!["static", "dynamic", "kinematic"].includes(i.motion))
                throw new Error("motion must be static, dynamic or kinematic");
        }
        else if (typeof i?.dynamic !== "boolean") {
            throw new Error("dynamic must be true or false");
        }
        if (i?.mass !== undefined && !(isNum(i.mass) && i.mass > 0))
            throw new Error("mass must be a positive number");
        return { id: Number.isInteger(i.id) ? i.id : (() => { throw new Error("id must be an integer"); })(), body: i };
    },
    plan: (p, scene) => {
        // The entity is checked before the shape-specific extents, so a plan naming a missing entity
        // reports that rather than complaining about extents for an entity that does not exist.
        findEntity(scene, p.id);
        const body = makeBody(p.body);
        const next = withEntities(scene, (s) => {
            const t = findEntity(s, p.id);
            t.body = body;
            // project.cjs refuses a physics entity that is not at the root of the hierarchy.
            if (t.parent !== null && t.parent !== undefined)
                t.parent = null;
        });
        return { next, resources: [`entity:${p.id}`, "field:body"], summary: `physics on entity ${p.id}: ${body.shape}, ${body.motion}` };
    },
};
export const setAnimation = {
    name: "entity_set_animation",
    kind: "write",
    parse: (i) => ({
        id: Number.isInteger(i?.id) ? i.id : (() => { throw new Error("id must be an integer"); })(),
        skeleton: need(i?.skeleton, "skeleton"),
        clip: need(i?.clip, "clip"),
    }),
    plan: (p, scene) => {
        findEntity(scene, p.id);
        const next = withEntities(scene, (s) => {
            const t = findEntity(s, p.id);
            t.animation = animationValue(t, p);
        });
        return { next, resources: [`entity:${p.id}`, "field:animation"], summary: `animation "${p.clip}" on entity ${p.id}` };
    },
};
export const placeAsset = {
    name: "asset_place",
    kind: "write",
    parse: (i) => {
        const path = need(i?.path, "path");
        if (/^[a-zA-Z]:|^\/|\.\.|\\/.test(path))
            throw new Error("asset path must be project-relative with forward slashes");
        const ext = path.split(".").pop()?.toLowerCase();
        if (!["glb", "gltf", "png", "jpg", "jpeg", "ogg", "wav"].includes(ext ?? ""))
            throw new Error(`unsupported asset type .${ext}`);
        return { path, name: need(i?.name ?? path.split("/").pop(), "name"), position: i?.position === undefined ? [0, 0, 0] : num3(i.position, "position") };
    },
    plan: (p, scene) => {
        const id = scene.nextId;
        const ext = p.path.split(".").pop().toLowerCase();
        // The entity field the asset maps onto, written top-level so the engine reads it.
        const field = ["glb", "gltf"].includes(ext) ? "mesh" : ["ogg", "wav"].includes(ext) ? "audio" : "texture";
        const next = withEntities(scene, (s) => {
            s.entities.push({ id, name: p.name, parent: null, transform: { position: p.position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, [field]: p.path });
            s.nextId = id + 1;
        });
        return { next, resources: [`entity:${id}`, `asset:${p.path}`], summary: `place ${p.path} as entity ${id}` };
    },
};
export const sceneTools = [
    readScene, inspectEntity, runtimeInspect, createEntity, setTransform, setComponent,
    setPhysics, setAnimation, setMaterial, setTerrain, setCharacter, placeAsset,
];
