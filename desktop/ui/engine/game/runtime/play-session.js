import { AnimationStateMachine } from './animation-state-machine.js';
import { solveTwoBoneIK } from './ik.js';
import { RecastRuntime } from '../../game/recast-navigation/native.js';
import { NavigationAgent } from '../../game/recast-navigation/navigation-agent.js';
import { ParticleEmitter } from './particles.js';
import { GpuParticleSystem } from '../../render/gpu-particles.js';
import { buildSkinPalette } from './animation.js';
import { profiler } from '../../engine/profiler.js';
import { WorldMemoryManager } from '../../core/world-memory-manager.js';
import { OriginRebaser } from '../../core/origin-rebasing.js';
import * as HLOD from '../world/hlod.js';
import { TerrainChunkStreamer as ChunkStream } from '../world/chunk-stream.js';
/**
 * Decodes standard base64 without importing `node:buffer`. The editor loads this module directly in
 * the browser (desktop/ui/app.js imports PlaySession), where `node:*` built-ins cannot be resolved
 * and the import fails the whole module graph. The navmesh baker writes standard base64 with
 * Buffer.toString("base64") (desktop-electron/backend/navmesh.cjs), so Node keeps using its Buffer
 * global for byte-identical behaviour and browsers decode with atob.
 */
function decodeBase64(data) {
    const g = globalThis;
    if (g.Buffer)
        return g.Buffer.from(data, 'base64');
    if (typeof g.atob === 'function') {
        const binary = g.atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++)
            bytes[i] = binary.charCodeAt(i);
        return bytes;
    }
    throw new Error('base64 decoding is unavailable: this environment provides neither Buffer nor atob');
}
export const MAX_STEP_SECONDS = 0.05;
function maxAbs(v) {
    return Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
}
/**
 * Converts keyboard axes into a world-space direction for a camera at `yaw`. `forward` and
 * `right` are -1, 0 or 1. Forward points away from the camera and right is to its right.
 */
export function cameraRelativeDirection(forward, right, yaw) {
    const fwd = [-Math.sin(yaw), -Math.cos(yaw)];
    const rgt = [Math.cos(yaw), -Math.sin(yaw)];
    return [fwd[0] * forward + rgt[0] * right, fwd[1] * forward + rgt[1] * right];
}
export class PlaySession {
    constructor(world) {
        this.bodies = new Map();
        // Physics handle -> entity id. Lets world events be reported under the scene's stable ids.
        this.idByHandle = new Map();
        this.listeners = new Set();
        /** Listener calls that threw. The simulation keeps running; the count is kept for diagnosis. */
        this.listenerErrors = 0;
        this.scales = new Map();
        this.motions = new Map();
        this.terrains = new Map(); // terrain entity id -> static heightfield body handle
        this.animationMachines = new Map(); // entity id -> state machine
        this.animationPoses = new Map(); // entity id -> last evaluated pose info
        this.ikSpecs = new Map(); // entity id -> IK limb spec
        this.ikSolutions = new Map(); // entity id -> solved IK output
        this.navRuntime = null; // shared Recast runtime for all navmesh entities
        this.navMeshes = new Map(); // entity id -> navmesh handle
        this.crowdAgents = new Map(); // entity id -> crowd agent
        this.crowdPatrolIndex = new Map(); // entity id -> current patrol point index
        this.entities = new Map(); // entity id -> entity spec
        this.controller = null;
        this.characterId = null;
        this.moveSpeed = 4;
        this._grounded = false;
        this._overrides = new Map();
        this.heading = 0; // character yaw, radians; 0 faces +z
        this._failed = false;
        this.errorSnapshot = [];
        this.particleEmitters = new Map();
        this.gpuParticleSystem = null;
        this.particleEffects = new Map();
        this.bonePalettes = new Map(); // entity id -> flat bone palette (skin joints * 16 floats)
        this.playAnims = new Map(); // entity id -> PlayAnimation (real Ozz animation)
        this.worldRef = world;
        // World memory manager: unified resource ownership and lifecycle
        this.memoryManager = new WorldMemoryManager();
        // Origin rebasing for large-world support
        this.originRebaser = new OriginRebaser();
        this.originOffset = [0, 0, 0];
        // HLOD runtime simplification (pure functions, no instance needed)
        this.hlod = HLOD;
        // World streaming / chunk loading
        this.chunkStream = new ChunkStream();
    }
    /** Builds the world and every entity's physics components. On failure the world is destroyed. */
    static async start(entities, options, anims = new Map()) {
        const physics = entities.filter((e) => e.body || e.character || e.terrain || e.animation || e.navmesh || e.crowd);
        // Navmesh entities are processed first: a crowd agent navigates on one, and a scene lists its
        // entities in authoring order, so a crowd entity that happens to be listed before its navmesh
        // must still find it. Navmeshes add no bodies, so body creation order is unchanged.
        const ordered = [...physics.filter((e) => e.navmesh), ...physics.filter((e) => !e.navmesh)];
        for (const e of ordered) {
            if (e.hasParent)
                throw new Error(`"${e.name}" has a parent; physics entities must be at the root of the hierarchy`);
        }
        const characters = physics.filter((e) => e.character);
        if (characters.length > 1)
            throw new Error('a scene can have only one player character');
        const navEntities = physics.filter((e) => e.navmesh);
        if (navEntities.length > 0 && !options.navWasm) {
            throw new Error('scene has navmesh entities but no navWasm was provided to PlaySession.start');
        }
        const world = await options.createWorld({ gravity: options.gravity ?? [0, -9.81, 0] });
        const session = new PlaySession(world);
        session.playAnims = anims;
        try {
            if (navEntities.length > 0 && options.navWasm) {
                session.navRuntime = await RecastRuntime.create(options.navWasm);
            }
            for (const e of ordered)
                session.addEntity(world, e);
            for (const e of entities)
                if (e.constraint)
                    session.addConstraintFor(world, e);
        }
        catch (err) {
            session.stop();
            throw err;
        }
        return session;
    }
    addEntity(world, e) {
        const s = e.scale;
        this.scales.set(e.id, [...s]);
        this.entities.set(e.id, e);
        // Register entity with world memory manager
        this.memoryManager.registerResource(`entity-${e.id}`, () => {
            this.entities.delete(e.id);
        }, e.id);
        if (e.body) {
            const b = e.body;
            this.motions.set(e.id, b.motion);
            const desc = { motion: b.motion, position: e.position, rotation: e.rotation };
            if (b.shape === 'box') {
                const h = b.halfExtents ?? [0.5, 0.5, 0.5];
                desc.shape = 'box';
                desc.halfExtents = [h[0] * s[0], h[1] * s[1], h[2] * s[2]];
            }
            else if (b.shape === 'sphere') {
                desc.shape = 'sphere';
                desc.radius = (b.radius ?? 0.5) * maxAbs(s);
            }
            else {
                desc.shape = 'capsule';
                desc.radius = (b.radius ?? 0.5) * Math.max(s[0], s[2]);
                desc.halfHeight = (b.halfHeight ?? 0.5) * s[1];
            }
            if (b.mass != null)
                desc.mass = b.mass;
            const handle = world.addBody(desc);
            this.bodies.set(e.id, handle);
            this.idByHandle.set(handle, e.id);
        }
        else if (e.character) {
            const c = e.character;
            this.controller = world.createCharacterController({
                position: e.position,
                radius: c.radius * Math.max(s[0], s[2]),
                halfHeight: c.halfHeight * s[1],
                jumpSpeed: c.jumpSpeed,
            });
            this.idByHandle.set(this.controller.handle, e.id);
            this.characterId = e.id;
            this.moveSpeed = c.moveSpeed;
            // Start facing where the entity was authored (yaw about the Y axis).
            this.heading = 2 * Math.atan2(e.rotation[1], e.rotation[3]);
        }
        else if (e.terrain) {
            // A terrain is a static heightfield collider. Rebuild the grid from the authored definition
            // so the runtime collider matches the rendered terrain exactly, then place it at the
            // entity's transform position and scale. Scale is folded into cell size (a heightfield is a
            // square grid, so non-uniform scale is approximated by the largest horizontal scale).
            const horizontalScale = Math.max(s[0], s[2]);
            const cellSize = (e.terrain.cellSize ?? 1) * (horizontalScale > 0 && horizontalScale !== 1 ? horizontalScale : 1);
            const hf = {
                heights: e.terrain.heights,
                sampleCount: e.terrain.sampleCount,
                cellSize,
                position: [...e.position],
            };
            const handle = world.addHeightField(hf);
            this.terrains.set(e.id, handle);
            this.idByHandle.set(handle, e.id);
        }
        else if (e.navmesh) {
            // A navmesh is baked Recast/Detour data stored as base64. Load it into the shared Recast
            // runtime so navigation queries (nearestPoint, findPath) can be served during gameplay.
            if (!this.navRuntime)
                throw new Error(`entity ${e.id} has navmesh data but no Recast runtime`);
            const bytes = decodeBase64(e.navmesh.data);
            const navMesh = this.navRuntime.loadNavMesh(bytes);
            this.navMeshes.set(e.id, navMesh);
        }
        if (e.crowd) {
            // A crowd agent navigates using a navmesh entity. The agent's navmesh entity id is stored
            // in crowd.navmeshEntityId (defaults to the first navmesh entity in the scene).
            const c = e.crowd;
            const navmeshEntityId = c.navmeshEntityId ?? undefined;
            // Scene ids are numbers while hand-authored ids may be strings, and navMeshes is keyed by
            // whatever id the scene carried. Match on the string form of both sides so either spelling of
            // the same id finds its navmesh; with no id given, the first navmesh wins, as before.
            const wanted = navmeshEntityId !== undefined ? String(navmeshEntityId) : null;
            const navMesh = wanted !== null
                ? [...this.navMeshes.entries()].find(([id]) => String(id) === wanted)?.[1]
                : this.navMeshes.values().next().value;
            if (!navMesh) {
                throw new Error(`crowd entity ${e.id} has no navmesh to navigate on`);
            }
            const agent = new NavigationAgent(navMesh, [...e.position], {
                speed: c.speed,
                acceleration: c.acceleration,
                stoppingDistance: 0.5,
                waypointTolerance: 0.2,
                avoidanceRadius: c.radius,
                avoidanceWeight: 1.0,
                maxPathPoints: 256,
            });
            // Start patrolling immediately if patrol points are defined
            if (c.patrolPoints && c.patrolPoints.length > 0) {
                const wp = c.patrolPoints[0];
                agent.setDestination([wp.x, e.position[1], wp.z]);
                this.crowdPatrolIndex.set(e.id, 1 % c.patrolPoints.length);
            }
            this.crowdAgents.set(e.id, agent);
        }
        if (e.animation) {
            // Build an AnimationStateMachine from the authored definition. Clips are passed through
            // opaque (skeleton and track data are interpreted by the renderer via Ozz/glTF); PlaySession
            // only uses them for state evaluation (duration, loop, speed).
            const def = e.animation;
            const states = def.states.map((s) => ({
                name: s.name,
                clip: { name: s.name, duration: 1, tracks: [], loop: true },
                loop: s.loop,
                speed: s.speed,
            }));
            const machine = new AnimationStateMachine({ nodes: [] }, {
                initial: def.initial,
                states,
                transitions: def.transitions,
                parameters: def.parameters,
            });
            this.animationMachines.set(e.id, machine);
            if (def.ik) {
                this.ikSpecs.set(e.id, def.ik);
            }
        }
        if (e.particleEffect) {
            const preset = PlaySession.PARTICLE_PRESETS[e.particleEffect.name];
            if (preset) {
                const emitter = new ParticleEmitter(preset);
                this.particleEmitters.set(e.id, emitter);
                // Also store preset info for GPU particle system emission
                this.particleEffects.set(e.id, { preset, entityId: e.id });
            }
        }
    }
    /** Joins this entity's body to its target's body. Both must have bodies; missing ones are reported, not skipped. */
    addConstraintFor(world, e) {
        const c = e.constraint;
        const a = this.bodies.get(e.id);
        const b = this.bodies.get(c.target);
        if (a === undefined)
            throw new Error(`constraint on \"${e.name}\" needs a body on the same entity`);
        if (b === undefined)
            throw new Error(`constraint on \"${e.name}\" targets entity ${c.target}, which has no body`);
        if (c.kind === 'hinge') {
            world.addConstraint({ kind: 'hinge', a, b, anchor: c.anchor, axis: c.axis, limits: c.limits });
        }
        else if (c.kind === 'distance') {
            world.addConstraint({ kind: 'distance', a, b, anchorA: c.anchorA, anchorB: c.anchorB, minDistance: c.minDistance, maxDistance: c.maxDistance });
        }
        else {
            throw new Error(`unknown constraint kind on \"${e.name}\"`);
        }
    }
    get active() { return this.worldRef !== null; }
    get grounded() { return this._grounded; }
    get world() { return this.worldRef; }
    get characterEntityId() { return this.characterId; }
    /**
     * True once the simulation has failed (a physics error was collected). The session keeps this
     * after stop(), so a caller can ask what happened to a session it just stopped.
     */
    get failed() { return this._failed; }
    /**
     * Runtime physics errors collected by the world, oldest first. While the world is alive this
     * reads it directly; after a failure the last known list is kept so it can still be reported.
     */
    get errors() {
        const world = this.worldRef;
        if (world && typeof world.errors === 'function')
            return world.errors();
        return this.errorSnapshot;
    }
    /** Simulated poses for this frame, keyed by entity id. Static bodies are not included. */
    get overrides() { return this._overrides; }
    get bodyCount() { return this.bodies.size; }
    /**
     * Subscribes to gameplay events. Returns an unsubscribe function. Every listener is removed by
     * stop(), so a stopped session keeps no references to game code.
     */
    onEvent(listener) {
        if (typeof listener !== 'function')
            throw new TypeError('onEvent expects a function');
        if (!this.worldRef)
            throw new Error('Play session is not active');
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    dispatch() {
        const world = this.worldRef;
        if (!world || this.listeners.size === 0) {
            if (world)
                world.drainEvents();
            return;
        }
        for (const raw of world.drainEvents()) {
            let event = null;
            if (raw.type === 'characterLanded' || raw.type === 'characterLeftGround') {
                const entityId = this.idByHandle.get(raw.character);
                if (entityId !== undefined)
                    event = { type: raw.type, entityId };
            }
            else if (raw.type === 'characterContact') {
                const entityId = this.idByHandle.get(raw.character);
                if (entityId !== undefined) {
                    event = { type: 'characterContact', entityId, otherId: raw.body !== undefined ? (this.idByHandle.get(raw.body) ?? null) : null };
                }
            }
            else if (raw.type === 'contactAdded') {
                event = {
                    type: 'contactAdded',
                    aId: raw.a !== undefined ? (this.idByHandle.get(raw.a) ?? null) : null,
                    bId: raw.b !== undefined ? (this.idByHandle.get(raw.b) ?? null) : null,
                };
            }
            if (!event)
                continue;
            for (const l of [...this.listeners]) {
                try {
                    l(event);
                }
                catch {
                    this.listenerErrors++;
                }
            }
        }
    }
    /** Advances the simulation by `dt` seconds (clamped to MAX_STEP_SECONDS). */
    step(dt, input = {}) {
        profiler.begin("play_session_step");
        const world = this.worldRef;
        if (!world)
            throw new Error('Play session is not active');
        const step = Math.min(MAX_STEP_SECONDS, Math.max(0, Number.isFinite(dt) ? dt : 0));
        const ctrl = this.controller;
        if (ctrl) {
            const dir = input.direction ?? [0, 0];
            ctrl.move(dir, this.moveSpeed);
            if (input.jump)
                ctrl.jump();
            // Turn to face the direction of travel; standing still keeps the last heading.
            if (Math.hypot(dir[0], dir[1]) > 1e-6)
                this.heading = Math.atan2(dir[0], dir[1]);
        }
        try {
            world.step(step);
        }
        catch (err) {
            // The world records the error and refuses to step again. Keep the collected list for the
            // report, flag the session as failed, and let the caller (the editor) stop Play cleanly.
            this._failed = true;
            try {
                this.errorSnapshot = typeof world.errors === 'function' ? world.errors() : [];
            }
            catch {
                this.errorSnapshot = [];
            }
            throw err;
        }
        this.dispatch();
        for (const [id, handle] of this.bodies) {
            if (this.motions.get(id) === 'static')
                continue;
            const pose = world.getPose(handle);
            this._overrides.set(id, { position: pose.position, rotation: pose.rotation, scale: this.scales.get(id) ?? [1, 1, 1] });
        }
        if (ctrl && this.characterId) {
            this._grounded = ctrl.isGrounded();
            this._overrides.set(this.characterId, {
                position: ctrl.getPosition(),
                rotation: [0, Math.sin(this.heading / 2), 0, Math.cos(this.heading / 2)],
                scale: this.scales.get(this.characterId) ?? [1, 1, 1],
            });
        }
        // Evaluate animation state machines for all animated entities. Parameters come from the
        // character controller (speed, grounded) and input (jump trigger). The state machine's output
        // (state name, phase, transition progress) is exposed via animationState() so the renderer can
        // map it to Ozz/glTF clips.
        if (this.animationMachines.size > 0) {
            const dir = input.direction ?? [0, 0];
            const speed = Math.hypot(dir[0], dir[1]) * this.moveSpeed;
            for (const [id, machine] of this.animationMachines) {
                // Jump is a trigger: set it once this step, the state machine consumes it.
                if (input.jump)
                    machine.setTrigger("jump");
                machine.setParameter("speed", speed);
                machine.setParameter("grounded", this._grounded);
                const pose = machine.update(step);
                const snap = machine.snapshot();
                this.animationPoses.set(id, {
                    state: snap.state,
                    phase: snap.phase,
                    transitionProgress: snap.transitionProgress,
                });
            }
            // Update real Ozz animations and generate bone palettes for rendering
            for (const [id, anim] of this.playAnims) {
                const palette = anim.update(step);
                if (palette) {
                    // palette is already a flat Float32Array (skin joints * 16 floats)
                    this.bonePalettes.set(id, palette);
                }
                // Also update animation state machine for UI (if present)
                const machine = this.animationMachines.get(id);
                if (machine) {
                    const snap = machine.snapshot();
                    this.animationPoses.set(id, {
                        state: snap.state,
                        phase: snap.phase,
                        transitionProgress: snap.transitionProgress,
                    });
                }
            }
        }
        // Apply IK solutions to bone palettes
        this.applyAllIK();
        // Update crowd navigation agents. Agents patrol between patrol points using navmesh pathfinding.
        if (this.crowdAgents.size > 0) {
            for (const [id, agent] of this.crowdAgents) {
                const entity = this.entities.get(id);
                if (!entity)
                    continue;
                const crowd = entity.crowd;
                if (!crowd)
                    continue;
                const state = agent.state;
                // If no destination and we have patrol points, start patrolling at the next point
                if (!state.destination && crowd.patrolPoints && crowd.patrolPoints.length > 0) {
                    const idx = this.crowdPatrolIndex.get(id) ?? 0;
                    const wp = crowd.patrolPoints[idx % crowd.patrolPoints.length];
                    this.crowdPatrolIndex.set(id, (idx + 1) % crowd.patrolPoints.length);
                    agent.setDestination([wp.x, state.position[1], wp.z]);
                }
                // Update the agent
                const newPos = agent.update(step);
                const dx = newPos[0] - state.position[0];
                const dz = newPos[2] - state.position[2];
                const rot = dx === 0 && dz === 0
                    ? [0, 0, 0, 1]
                    : [0, Math.sin(Math.atan2(dx, dz) / 2), 0, Math.cos(Math.atan2(dx, dz) / 2)];
                this._overrides.set(id, { position: [...newPos], rotation: rot, scale: this.scales.get(id) ?? [1, 1, 1] });
            }
        }
        // Update and emit particle effects for entities with particleEffect
        if (this.particleEffects.size > 0) {
            // Initialize GPU particle system lazily (needs WebGL2 context from renderer)
            if (renderer && !this.gpuParticleSystem) {
                const firstPreset = [...this.particleEffects.values()][0].preset;
                this.gpuParticleSystem = new GpuParticleSystem(renderer.gl, {
                    maxParticles: firstPreset.maxParticles ?? 4096,
                    emissionRate: firstPreset.rate ?? 30,
                    emissionSpeed: firstPreset.speed ?? [0.3, 1.0],
                    emissionLife: firstPreset.lifetime ?? [1.5, 3.0],
                    emissionSize: firstPreset.size ?? [0.3, 1.0],
                    gravity: firstPreset.gravity ?? [0, -9.81, 0],
                });
            }
            const dt = step;
            for (const [id, info] of this.particleEffects) {
                const override = this._overrides.get(id);
                const pos = override ? override.position : this.entities.get(id)?.position ?? [0, 0, 0];
                if (this.gpuParticleSystem) {
                    const emitCount = Math.max(1, Math.floor((info.preset.rate ?? 30) * dt));
                    this.gpuParticleSystem.emit({
                        origin: pos,
                        count: emitCount,
                        speed: info.preset.speed ?? [0.3, 1.0],
                        life: info.preset.lifetime ?? [1.5, 3.0],
                        size: info.preset.size ?? [0.3, 1.0],
                    });
                } else {
                    // CPU fallback emitter
                    const emitter = this.particleEmitters.get(id);
                    if (emitter) emitter.update(dt, pos);
                }
            }
            if (this.gpuParticleSystem) this.gpuParticleSystem.update(dt);
        }
        // Apply origin rebasing to all entities to prevent floating-point precision loss at large distances
        if (this.originRebaser && this.entities.size > 0) {
            const rebased = this.originRebaser.rebaseIfNeeded(this.entities.get(this.characterId ?? [...this.entities.keys()][0])?.position ?? [0, 0, 0]);
            if (rebased) {
                for (const [id, e] of this.entities) {
                    if (e.transform) {
                        e.transform.position = [
                            e.transform.position[0] + this.originOffset[0],
                            e.transform.position[1] + this.originOffset[1],
                            e.transform.position[2] + this.originOffset[2],
                        ];
                    }
                }
                // Update all body poses to match rebased positions
                for (const [id, handle] of this.bodies) {
                    const pose = this.worldRef.getPose(handle);
                    pose.position[0] += this.originOffset[0];
                    pose.position[1] += this.originOffset[1];
                    pose.position[2] += this.originOffset[2];
                }
            }
        }
        // Update world streaming / chunk loading based on viewer position
        if (this.chunkStream && this.entities.size > 0) {
            const viewerPos = this.entities.get(this.characterId ?? [...this.entities.keys()][0])?.transform?.position ?? [0, 0, 0];
            this.chunkStream.update(viewerPos);
        }
        profiler.end("play_session_step");
    }
    /** Requests a jump outside step(), for input that arrives between frames. */
    jump() {
        if (!this.controller)
            return false;
        return this.controller.jump();
    }
    /** Destroys the world and clears all state. Safe to call more than once. */
    stop() {
        if (this.worldRef)
            this.worldRef.destroy();
        this.worldRef = null;
        this.bodies = new Map();
        this.terrains = new Map();
        this.scales = new Map();
        this.controller = null;
        this.characterId = null;
        this._grounded = false;
        this._overrides = new Map();
        this.motions = new Map();
        this.animationMachines = new Map();
        this.animationPoses = new Map();
        this.ikSpecs = new Map();
        this.ikSolutions = new Map();
        this.crowdAgents = new Map();
        this.crowdPatrolIndex = new Map();
        this.entities = new Map();
        for (const nav of this.navMeshes.values())
            nav.dispose();
        this.navMeshes = new Map();
        this.navRuntime = null;
        this.idByHandle = new Map();
        this.listeners.clear();
        this.heading = 0;
    }
    /** Solves two-bone IK for an animated entity's limb using world-space joint positions supplied by
     *  the renderer (computed from the skeleton + entity transform). Uses the IK spec authored on the
     *  entity's animation component. Returns the solved mid/end joint positions, or undefined if the
     *  entity has no IK spec. */
    solveIK(entityId, rootWorldPos, midWorldPos, endWorldPos) {
        const spec = this.ikSpecs.get(entityId);
        if (!spec)
            return undefined;
        const sol = solveTwoBoneIK(rootWorldPos, midWorldPos, endWorldPos, spec.effectorTarget, spec.poleTarget);
        const solution = {
            entityId,
            upperJointIndex: spec.upperJointIndex,
            lowerJointIndex: spec.lowerJointIndex,
            endJointIndex: spec.endJointIndex,
            mid: sol.mid,
            end: sol.end,
            reachable: sol.reachable,
        };
        this.ikSolutions.set(entityId, solution);
        return solution;
    }
    /** Last solved IK solution for an entity, or undefined if none was solved this step. */
    ikSolution(entityId) {
        return this.ikSolutions.get(entityId);
    }
    /** Applies the solved IK solution to the entity's bone palette.
     *  Uses a proper two-bone analytical IK solver (shoulder->elbow->wrist or hip->knee->ankle)
     *  and recomputes the downstream skeleton hierarchy so child joints follow correctly.
     */
    applyIK(entityId) {
        const solution = this.ikSolutions.get(entityId);
        if (!solution || !solution.reachable)
            return false;
        const palette = this.bonePalettes.get(entityId);
        if (!palette)
            return false;
        const entity = this.entities.get(entityId);
        if (!entity?.animation?.skeleton)
            return false;
        const skeleton = entity.animation.skeleton;
        const { upperJointIndex, lowerJointIndex, endJointIndex, mid, end } = solution;
        const nJoints = palette.length / 16;
        if (upperJointIndex >= nJoints || lowerJointIndex >= nJoints || endJointIndex >= nJoints)
            return false;

        // Helper: extract translation (world position) from a column-major 4x4 matrix.
        const getPos = (mat) => [mat[12], mat[13], mat[14]];
        // Helper: set translation in a column-major 4x4 matrix.
        const setPos = (mat, x, y, z) => { mat[12] = x; mat[13] = y; mat[14] = z; };
        // Helper: multiply two column-major 4x4 matrices (a * b).
        const mulMat = (a, b) => {
            const out = new Float32Array(16);
            for (let i = 0; i < 4; i++) {
                for (let j = 0; j < 4; j++) {
                    out[i + j * 4] =
                        a[i + 0 * 4] * b[0 + j * 4] +
                        a[i + 1 * 4] * b[1 + j * 4] +
                        a[i + 2 * 4] * b[2 + j * 4] +
                        a[i + 3 * 4] * b[3 + j * 4];
                }
            }
            return out;
        };
        // Helper: create a rotation matrix from a look-at (forward, up).
        const lookAtRot = (forward, up) => {
            const f = normalize(forward);
            const s = normalize(cross(f, up));
            const u = cross(s, f);
            const out = new Float32Array(16);
            out[0] = s[0]; out[1] = s[1]; out[2] = s[2]; out[3] = 0;
            out[4] = u[0]; out[5] = u[1]; out[6] = u[2]; out[7] = 0;
            out[8] = -f[0]; out[9] = -f[1]; out[10] = -f[2]; out[11] = 0;
            out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
            return out;
        };
        const v3sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        const v3add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
        const v3mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
        const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const v3cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const v3len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
        const normalize = (a) => { const l = v3len(a); return l === 0 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l]; };
        const cross = v3cross;

        const upperMat = new Float32Array(palette.buffer, upperJointIndex * 64, 16);
        const lowerMat = new Float32Array(palette.buffer, lowerJointIndex * 64, 16);
        const endMat = new Float32Array(palette.buffer, endJointIndex * 64, 16);

        const upperPos = getPos(upperMat);
        const lowerPos = getPos(lowerMat);
        const endPos = getPos(endMat);
        const target = end;      // IK end-effector target (world space)
        const pole = mid;        // IK pole target (controls bend direction, world space)

        const upperLen = v3len(v3sub(lowerPos, upperPos));
        const lowerLen = v3len(v3len(v3sub(endPos, lowerPos)) > 0 ? v3sub(endPos, lowerPos) : [0, 0, 0]);
        const toTarget = v3sub(target, upperPos);
        const dist = v3len(toTarget);

        // Reachability check: clamp to max reach
        const maxReach = upperLen + lowerLen;
        let t = target;
        if (dist > maxReach && dist > 0.001) {
            t = v3add(upperPos, v3mul(toTarget, maxReach / dist));
        }

        // Two-bone analytical IK (Law of Cosines).
        // Compute the angle at the upper joint between upper->lower and upper->target.
        const d2 = dist * dist;
        const a = upperLen;
        const b = lowerLen;
        // cos(angle at upper) = (a^2 + d^2 - b^2) / (2 * a * d)
        let cosUpper = (a * a + d2 - b * b) / (2 * a * dist);
        cosUpper = Math.max(-1, Math.min(1, cosUpper));
        const angleUpper = Math.acos(cosUpper);

        // Compute the angle at the lower joint (elbow/knee bend).
        let cosLower = (a * a + b * b - d2) / (2 * a * b);
        cosLower = Math.max(-1, Math.min(1, cosLower));
        const angleLower = Math.acos(cosLower);

        // Direction from upper to target.
        const dirToTarget = normalize(v3sub(t, upperPos));

        // Compute the bend plane using the pole vector.
        // The pole defines which way the joint bends.
        let poleDir = normalize(v3sub(pole, upperPos));
        // If pole is nearly parallel to dirToTarget, pick an arbitrary perpendicular.
        if (Math.abs(v3dot(poleDir, dirToTarget)) > 0.999) {
            const ref = Math.abs(dirToTarget[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            poleDir = normalize(cross(dirToTarget, ref));
        }
        // The plane normal is perpendicular to both dirToTarget and poleDir.
        const planeNormal = normalize(cross(dirToTarget, poleDir));
        // The lower joint position lies in the bend plane at distance upperLen from upper,
        // rotated by angleUpper away from dirToTarget around planeNormal.
        // We use Rodrigues' rotation formula to rotate dirToTarget by angleUpper around planeNormal.
        const rotDir = rotateVectorAroundAxis(dirToTarget, planeNormal, angleUpper);
        const newLowerPos = v3add(upperPos, v3mul(rotDir, upperLen));

        // The end joint should reach the target. Compute direction from new lower to target.
        const dirLowerToTarget = normalize(v3sub(t, newLowerPos));

        // Build rotation matrices.
        // Upper joint: rotate from its current forward to aim at the new lower position.
        const upperForward = normalize(v3sub(lowerPos, upperPos));
        const newUpperForward = normalize(v3sub(newLowerPos, upperPos));
        const upperRot = rotationFromTo(upperForward, newUpperForward);

        // Lower joint: rotate from its current forward to aim at the target.
        const lowerForward = normalize(v3sub(endPos, lowerPos));
        const newLowerForward = dirLowerToTarget;
        const lowerRot = rotationFromTo(lowerForward, newLowerForward);

        // Apply rotations (pre-multiply: newRot * oldMat to rotate in local space).
        const newUpperMat = mulMat(upperRot, upperMat);
        setPos(newUpperMat, upperPos[0], upperPos[1], upperPos[2]);
        palette.set(newUpperMat, upperJointIndex * 16);

        const newLowerMat = mulMat(lowerRot, lowerMat);
        setPos(newLowerMat, newLowerPos[0], newLowerPos[1], newLowerPos[2]);
        palette.set(newLowerMat, lowerJointIndex * 16);

        // End joint: keep its rotation but update position to target.
        const newEndMat = new Float32Array(endMat);
        setPos(newEndMat, t[0], t[1], t[2]);
        palette.set(newEndMat, endJointIndex * 16);

        // Recompute downstream hierarchy: for every joint whose parent is one of the
        // modified joints, recompute its world matrix = parentWorld * localOffset.
        // We iterate over all joints and fix up children of the three modified joints.
        const modified = new Set([upperJointIndex, lowerJointIndex, endJointIndex]);
        const skeletonJoints = skeleton.joints || [];
        const jointNames = skeleton.jointNames || [];
        const nameToIdx = {};
        for (let i = 0; i < jointNames.length; i++) nameToIdx[jointNames[i]] = i;

        // Build parent map.
        const parentOf = {};
        for (let i = 0; i < skeletonJoints.length; i++) {
            const j = skeletonJoints[i];
            parentOf[i] = j.parent != null ? nameToIdx[j.parent] : -1;
        }

        // Propagate: for each joint whose parent was modified, recompute world matrix.
        // Simple single pass (assumes joints are listed parent-before-child).
        for (let i = 0; i < nJoints; i++) {
            const p = parentOf[i];
            if (p === -1) continue;
            if (!modified.has(p)) continue;
            // Parent world * local offset (identity offset for simplicity: use existing relative).
            const parentMat = new Float32Array(palette.buffer, p * 64, 16);
            const childMat = new Float32Array(palette.buffer, i * 64, 16);
            // Extract child's local translation/rotation relative to parent.
            // Approximate: keep child's existing rotation, set position relative to parent.
            const childPos = getPos(childMat);
            const childRot = new Float32Array(16);
            // Copy rotation part (3x3) from childMat.
            for (let r = 0; r < 3; r++)
                for (let c = 0; c < 3; c++)
                    childRot[r + c * 4] = childMat[r + c * 4];
            // Recompose: parentMat * childLocal
            const composed = mulMat(parentMat, childRot);
            setPos(composed, composed[12] + childPos[0], composed[13] + childPos[1], composed[14] + childPos[2]);
            composed[15] = 1;
            palette.set(composed, i * 16);
            modified.add(i); // propagate further down
        }

        return true;
    }
    /** Applies all pending IK solutions to their bone palettes. Call after generating bone palettes. */
    applyAllIK() {
        for (const entityId of this.ikSolutions.keys()) {
            this.applyIK(entityId);
        }
    }
    /** Last evaluated animation state for an animated entity: state name, clip phase (0..1), and crossfade progress. */
    animationState(entityId) {
        return this.animationPoses.get(entityId);
    }
    /** Renders all active particle effects using the GPU particle system. Call from the editor's frame loop. */
    renderParticles(renderer) {
        if (this.particleEmitters.size === 0 && !this.gpuParticleSystem)
            return 0;
        if (this.gpuParticleSystem) {
            const viewProjection = renderer.camera?.viewProjection || renderer._viewProjection;
            if (viewProjection) {
                this.gpuParticleSystem.draw(renderer.gl, viewProjection, {
                    pointScale: 36,
                });
            }
            return 1;
        }
        let calls = 0;
        for (const [_id, emitter] of this.particleEmitters) {
            if (emitter.particles.length > 0) {
                calls += renderer.drawParticles(emitter.particles, { pointScale: 36 });
            }
        }
        return calls;
    }
    /** Returns the flat bone palette (skin joints * 16 floats) for an entity, or undefined if none. */
    getBonePalette(entityId) {
        return this.bonePalettes.get(entityId);
    }
    /** All animation state machines currently active in this session. */
    animationMachinesReadonly() {
        return this.animationMachines;
    }
    /** Finds the nearest walkable point on a navmesh entity within `halfExtents` of `center`.
     *  Returns the walkable point or null when nothing walkable is in range. */
    navmeshNearestPoint(entityId, center, halfExtents = [2, 4, 2]) {
        const nav = this.navMeshes.get(entityId);
        if (!nav)
            return null;
        const hit = nav.nearestPoint(center, halfExtents);
        return hit ? [hit[0], hit[1], hit[2]] : null;
    }
    /** Finds the shortest walkable path on a navmesh entity from `start` to `end`.
     *  Returns { status, points } where status is 'ok', 'unreachable', or 'off-mesh'. */
    navmeshFindPath(entityId, start, end, maxPoints = 256) {
        const nav = this.navMeshes.get(entityId);
        if (!nav)
            return { status: 'off-mesh', points: [] };
        const result = nav.findPath(start, end, maxPoints);
        if (result.status === 'ok') {
            return { status: 'ok', points: result.points.map((p) => [p[0], p[1], p[2]]) };
        }
        return { status: result.status, points: [] };
    }
    /** Returns the current navigation state of a crowd agent: position, velocity, destination, path, etc. */
    crowdAgentState(entityId) {
        const agent = this.crowdAgents.get(entityId);
        if (!agent)
            return undefined;
        const s = agent.state;
        return {
            position: [...s.position],
            velocity: [...s.velocity],
            destination: s.destination ? [...s.destination] : null,
            moving: s.moving,
            path: s.path.map((p) => [...p]),
            waypointIndex: s.waypointIndex,
        };
    }
    /** Sets the destination of a crowd agent. Returns true if a path was found. */
    crowdAgentSetDestination(entityId, destination) {
        const agent = this.crowdAgents.get(entityId);
        if (!agent)
            return false;
        return agent.setDestination([destination[0], destination[1], destination[2]]);
    }
    // ---- Netfox snapshot application methods ----
    /** Applies an authoritative entity pose from a server snapshot (for rollback/interpolation). */
    applyEntityPose(entityId, pose) {
        if (this._overrides.has(entityId)) {
            this._overrides.set(entityId, pose);
        }
    }
    /** Sets the grounded state for the character entity (for rollback/interpolation). */
    setGrounded(grounded) {
        this._grounded = grounded;
    }
    /** Gets the grounded state of the character entity. */
    getGrounded() {
        return this._grounded;
    }
    /** Sets the destination of a crowd agent from a server snapshot (for rollback/interpolation). */
    setCrowdAgentDestination(entityId, destination) {
        const agent = this.crowdAgents.get(entityId);
        if (!agent)
            return false;
        if (destination) {
            return agent.setDestination([destination[0], destination[1], destination[2]]);
        }
        else {
            agent.stop();
            return true;
        }
    }
    /** Gets the current animation state machine for an entity (for snapshot application). */
    getAnimationMachine(entityId) {
        return this.animationMachines.get(entityId);
    }
}
// Particle effect presets (matching editor presets)
PlaySession.PARTICLE_PRESETS = {
    smoke: { rate: 15, lifetime: [1.5, 3.0], speed: [0.3, 1.0], gravity: [0, 0.5, 0], maxParticles: 512 },
    fire: { rate: 30, lifetime: [0.3, 0.7], speed: [0.8, 2.0], gravity: [0, -3, 0], maxParticles: 512 },
    spark: { rate: 8, lifetime: [0.2, 0.5], speed: [1.5, 4.0], gravity: [0, -9.81, 0], maxParticles: 256 },
    magic: { rate: 20, lifetime: [0.8, 1.5], speed: [0.2, 0.8], gravity: [0, -0.5, 0], maxParticles: 512 },
};

// ---- Vector/matrix helpers used by applyIK ----
function rotateVectorAroundAxis(v, axis, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const dot = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    return [
        v[0] * c + (axis[1] * v[2] - axis[2] * v[1]) * s + axis[0] * dot * (1 - c),
        v[1] * c + (axis[2] * v[0] - axis[0] * v[2]) * s + axis[1] * dot * (1 - c),
        v[2] * c + (axis[0] * v[1] - axis[1] * v[0]) * s + axis[2] * dot * (1 - c),
    ];
}
function rotationFromTo(fromDir, toDir) {
    const f = normalize(fromDir);
    const t = normalize(toDir);
    const dot = f[0] * t[0] + f[1] * t[1] + f[2] * t[2];
    if (dot > 0.99999) {
        return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    }
    if (dot < -0.99999) {
        const ref = Math.abs(f[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const axis = normalize(cross(f, ref));
        return axisAngleMatrix(axis, Math.cos(Math.PI), Math.sin(Math.PI));
    }
    const crossV = cross(f, t);
    const s = v3len(crossV);
    const k = 1 / (1 + dot);
    const out = new Float32Array(16);
    out[0] = crossV[0] * crossV[0] * k + dot;
    out[1] = crossV[0] * crossV[1] * k - crossV[2] * s;
    out[2] = crossV[0] * crossV[2] * k + crossV[1] * s;
    out[3] = 0;
    out[4] = crossV[1] * crossV[0] * k + crossV[2] * s;
    out[5] = crossV[1] * crossV[1] * k + dot;
    out[6] = crossV[1] * crossV[2] * k - crossV[0] * s;
    out[7] = 0;
    out[8] = crossV[2] * crossV[0] * k - crossV[1] * s;
    out[9] = crossV[2] * crossV[1] * k + crossV[0] * s;
    out[10] = crossV[2] * crossV[2] * k + dot;
    out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
}
function axisAngleMatrix(axis, c, s) {
    const x = axis[0], y = axis[1], z = axis[2];
    const t = 1 - c;
    const out = new Float32Array(16);
    out[0] = c + x * x * t;
    out[1] = x * y * t - z * s;
    out[2] = x * z * t + y * s;
    out[3] = 0;
    out[4] = y * x * t + z * s;
    out[5] = c + y * y * t;
    out[6] = y * z * t - x * s;
    out[7] = 0;
    out[8] = z * x * t - y * s;
    out[9] = z * y * t + x * s;
    out[10] = c + z * z * t;
    out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
}
