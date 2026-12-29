export function assetKind(path) {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (["glb", "gltf"].includes(ext))
        return "model";
    if (["png", "jpg", "jpeg", "webp"].includes(ext))
        return "image";
    if (["wav", "ogg", "mp3"].includes(ext))
        return "audio";
    return null;
}
const words = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);
const stemOf = (path) => (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
/** Ranks project assets by how well their file name/tags match the request. Unrelated assets are left out. */
export function selectAssets(prompt, assets, opts = {}) {
    const asked = words(prompt);
    const askedSet = new Set(asked);
    const roleWords = new Set(["player", "character", "hero", "avatar", "enemy"]);
    const wantsRole = asked.some((w) => roleWords.has(w));
    const scored = [];
    for (const asset of assets) {
        const stem = words(stemOf(asset.path));
        const tags = (asset.tags ?? []).flatMap(words);
        let score = 0;
        for (const token of stem) {
            if (token.length >= 3 && askedSet.has(token))
                score += 3;
            else if (token.length >= 4 && asked.some((w) => w.length >= 4 && (w.startsWith(token) || token.startsWith(w))))
                score += 1;
            else if (token.length >= 2)
                score -= 0.25; // prefer a close name match over one with extra words
        }
        for (const tag of tags) {
            if (tag.length >= 3 && (askedSet.has(tag) || asked.some((w) => w.includes(tag))))
                score += 4;
        }
        // Role bonus (player/hero/enemy...) only for a short, focused name; "old_hero_backup" is a weak match.
        if (wantsRole && stem.length <= 2 && stem.some((t) => roleWords.has(t)))
            score += 2;
        if (score > 0)
            scored.push({ asset, score });
    }
    scored.sort((a, b) => b.score - a.score || a.asset.path.localeCompare(b.asset.path));
    return scored.slice(0, Math.max(1, opts.max ?? 4)).map((s) => s.asset);
}
/** Entity references inside step inputs: "$entity:Name" becomes the id of the entity named Name. */
export const ENTITY_REF_PREFIX = "$entity:";
const ref = (name) => `${ENTITY_REF_PREFIX}${name}`;
function hasAny(lower, list, tokens) {
    return list.some((w) => (w.includes(" ") ? lower.includes(w) : tokens.has(w)));
}
/**
 * Deterministic plan for a request. Reads the text for common game objects (ground, light, player,
 * crate) and project assets, and returns only tools from the shared scene registry. A model planner
 * can replace this (see createGame), this keeps creation working offline and gives tests a fixed plan.
 */
export function planGame(prompt, assets = []) {
    const lower = prompt.toLowerCase();
    const tokens = new Set(words(prompt));
    const steps = [];
    const title = prompt.trim().split(/\s+/).slice(0, 8).join(" ");
    const addGround = () => {
        steps.push({ tool: "entity_create", input: { name: "Ground", position: [0, -0.5, 0] }, label: "create ground" }, 
        // project.cjs requires the extents that go with the shape: a box needs halfExtents, a sphere a
        // radius, a capsule a radius and halfHeight. A body without them is refused at save time.
        { tool: "entity_set_physics", input: { id: ref("Ground"), shape: "box", motion: "static", mass: 1, halfExtents: [10, 0.5, 10] }, label: "ground collider" });
    };
    const addPlayer = () => {
        steps.push({ tool: "entity_create", input: { name: "Player", position: [0, 1, 0] }, label: "create player" }, { tool: "entity_set_physics", input: { id: ref("Player"), shape: "capsule", motion: "dynamic", mass: 70, radius: 0.4, halfHeight: 0.5 }, label: "player body" }, { tool: "entity_set_character", input: { id: ref("Player"), data: { radius: 0.4, halfHeight: 0.5, moveSpeed: 4, jumpSpeed: 6 } }, label: "player controller" });
    };
    if (hasAny(lower, ["floor", "ground", "terrain", "platform"], tokens))
        addGround();
    if (hasAny(lower, ["light", "sun", "daylight", "lamp"], tokens)) {
        // Only the marker entity is created. Lighting is a scene-level setting (scene.environment.light,
        // set through scene_set_environment), not a per-entity component, so there is no Light field to
        // write here; writing one would have produced an entity the engine ignores.
        steps.push({ tool: "entity_create", input: { name: "Sun", position: [0, 5, 0] }, label: "create light marker" });
    }
    if (hasAny(lower, ["player", "character", "hero", "avatar"], tokens))
        addPlayer();
    if (hasAny(lower, ["crate", "box", "cube", "barrel"], tokens)) {
        steps.push({ tool: "entity_create", input: { name: "Crate", position: [2, 1, 0] }, label: "create crate" }, { tool: "entity_set_physics", input: { id: ref("Crate"), shape: "box", motion: "dynamic", mass: 2, halfExtents: [0.5, 0.5, 0.5] }, label: "crate body" });
    }
    const picked = selectAssets(prompt, assets);
    picked.forEach((asset, index) => {
        if (asset.kind === "audio" || assetKind(asset.path) === "audio")
            return; // sounds are attached to entities, not placed
        const name = stemOf(asset.path);
        steps.push({
            tool: "asset_place",
            input: { path: asset.path, name, position: [(index - (picked.length - 1) / 2) * 2, 0, 0] },
            label: `place ${asset.path}`,
        });
    });
    // "Make a game" with no recognised words still gets a playable base: ground and a player.
    if (steps.length === 0) {
        addGround();
        addPlayer();
    }
    return { title: title || "Untitled game", steps };
}
function resolveRefs(value, entityIds, path = "input") {
    if (typeof value === "string") {
        if (!value.startsWith(ENTITY_REF_PREFIX))
            return value;
        const name = value.slice(ENTITY_REF_PREFIX.length);
        const id = entityIds.get(name);
        if (id === undefined)
            throw new Error(`${path} refers to entity "${name}", which does not exist`);
        return id;
    }
    if (Array.isArray(value))
        return value.map((v, i) => resolveRefs(v, entityIds, `${path}[${i}]`));
    if (value && typeof value === "object") {
        const out = {};
        for (const [k, v] of Object.entries(value))
            out[k] = resolveRefs(v, entityIds, `${path}.${k}`);
        return out;
    }
    return value;
}
function entityNames(scene) {
    const map = new Map();
    for (const e of scene.entities)
        if (!map.has(e.name))
            map.set(e.name, e.id);
    return map;
}
function isSceneWrite(registry, tool) {
    const def = registry.def(tool);
    return !!def && def.kind === "write" && def.sceneChange !== false;
}
/**
 * Creates a scene from a natural-language request. Every step is a registry call: the client's
 * permissions, the approver, version conflicts and persistence apply exactly as for any other edit.
 * Unknown entity references or a refused/failed step stop the plan; by default steps already
 * committed in this run are undone so the project is not left half-built.
 */
export async function createGame(prompt, opts) {
    if (typeof prompt !== "string" || !prompt.trim())
        throw new Error("a game request is required");
    const { registry, client } = opts;
    const assets = opts.assets ?? [];
    const before = registry.read();
    let title;
    let plan;
    if (opts.planner) {
        plan = await opts.planner(prompt, { scene: before.scene, version: before.version, tools: registry.list(client), assets });
        if (!Array.isArray(plan))
            throw new Error("the planner must return a list of steps");
    }
    else {
        const heuristic = planGame(prompt, assets);
        title = heuristic.title;
        plan = heuristic.steps;
    }
    const names = entityNames(before.scene);
    const steps = [];
    let rolledBack = 0;
    const rollback = async () => {
        if (opts.rollbackOnFailure === false)
            return;
        for (let i = steps.length - 1; i >= 0; i--) {
            const step = steps[i];
            if (!step.ok || !isSceneWrite(registry, step.tool))
                continue;
            const undone = await registry.undo(client);
            if (undone.ok)
                rolledBack++;
            else
                break;
        }
    };
    for (let i = 0; i < plan.length; i++) {
        const step = plan[i];
        if (!step || typeof step.tool !== "string" || !step.input || typeof step.input !== "object") {
            const error = `step ${i + 1} is not a valid { tool, input } step`;
            await rollback();
            return { ok: false, title, steps, error, version: registry.read().version, rolledBack };
        }
        let input;
        try {
            input = resolveRefs(step.input, names);
        }
        catch (err) {
            steps.push({ tool: step.tool, label: step.label, ok: false, error: err.message, code: "invalid_input" });
            await rollback();
            return { ok: false, title, steps, error: err.message, version: registry.read().version, rolledBack };
        }
        const res = await registry.call(client, step.tool, input);
        steps.push({
            tool: step.tool, label: step.label, ok: res.ok, version: res.version,
            ...(res.error ? { error: res.error.message, code: res.error.code } : {}),
        });
        if (!res.ok) {
            await rollback();
            return {
                ok: false, title, steps, error: res.error?.message ?? "step failed",
                version: registry.read().version, rolledBack,
            };
        }
        // New entities become referenceable by later steps of this plan.
        const now = registry.read().scene;
        const nextNames = entityNames(now);
        for (const [name, id] of nextNames)
            if (!names.has(name))
                names.set(name, id);
    }
    return { ok: true, title, steps, version: registry.read().version, rolledBack };
}
const PATTERNS = [
    { category: "missing_asset", pattern: /missing asset|asset\s+\S+\s+(not found|is missing|does not exist)|no such asset|ENOENT|not a GLB|GLB version|unsupported asset|\.glb.*(missing|not found)/i, suggestion: "Check the asset path is project-relative under assets/, re-import the file, and confirm it with the missing-asset check before exporting." },
    { category: "build", pattern: /error TS\d+|typescript|build failed|compilation failed|SyntaxError.*\.ts\b/i, suggestion: "Fix the reported TypeScript/build error, run the build again, and keep the first error as the one to fix." },
    { category: "scene", pattern: /entity \d+ does not exist|duplicate entity|unknown component|root of the hierarchy|formatVersion|nextId|invalid scene|scene changed \(version|parent \d+ does not exist/i, suggestion: "Validate the scene and fix the entity, component or hierarchy value named in the error; physics bodies, characters and enemies must be at the root." },
    { category: "physics", pattern: /jolt|physics|body limit|constraint|collider|shape must|mass must|dynamic must/i, suggestion: "Check the rigid body shape, mass and constraint target; release unused bodies and keep dynamic bodies at the scene root." },
    { category: "script", pattern: /TypeError|ReferenceError|RangeError|script failed|script ran longer|script must define|script.*timed out|code generation from strings/i, suggestion: "Open the script at the reported phase (compile/start/update/event/stop), guard the value that is undefined, and avoid endless loops; a failed script is skipped until retried." },
    { category: "test", pattern: /AssertionError|expected .* to (be|equal|match)|test failed|not ok \d+/i, suggestion: "Re-run the failing check with its full output, compare the actual and expected values, and fix the behaviour rather than the expectation." },
    { category: "network", pattern: /HTTP \d{3}|not reachable|ECONNREFUSED|fetch failed|timed out contacting|no adapter|model .* is not listed/i, suggestion: "Check the provider or model server is running at the configured URL, the model is installed/listed, and credentials are set. Unreachable servers are not retried silently." },
];
export function diagnoseText(text, severity = "error") {
    const evidence = String(text);
    for (const p of PATTERNS) {
        if (p.pattern.test(evidence))
            return { category: p.category, severity, message: evidence, suggestion: p.suggestion, evidence };
    }
    return { category: "unknown", severity, message: evidence, suggestion: "Read the surrounding log or stack trace for the first failure and re-run the check after fixing it.", evidence };
}
/** Classifies a list of error strings and script diagnostics into issues (order preserved). */
export function diagnoseFailures(input) {
    const issues = [];
    for (const raw of input.errors ?? []) {
        const text = typeof raw === "string" ? raw : String(raw);
        if (text.trim())
            issues.push(diagnoseText(text));
    }
    for (const raw of input.diagnostics ?? []) {
        if (typeof raw === "string") {
            if (raw.trim())
                issues.push(diagnoseText(raw));
            continue;
        }
        const d = raw;
        if (!d || typeof d.message !== "string")
            continue;
        const where = d.scriptId ? `script "${d.scriptId}"` : "script";
        const phase = d.phase ? ` (${d.phase})` : "";
        const text = `${where}${phase}: ${d.message}`;
        const issue = diagnoseText(text);
        // A script diagnostic is always a script issue, even when its message looks like another category.
        issues.push({ ...issue, category: "script", suggestion: PATTERNS.find((p) => p.category === "script").suggestion });
    }
    return issues;
}
function percentile(sorted, p) {
    if (!sorted.length)
        return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
    return sorted[idx];
}
const round = (n, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
/** Frame-time percentiles and budget checks with concrete, measurable suggestions. */
export function analyzePerformance(sample) {
    const frames = (sample.frameTimesMs ?? []).filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
    const sorted = [...frames].sort((a, b) => a - b);
    const avg = frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : null;
    const p95 = percentile(sorted, 0.95);
    const p99 = percentile(sorted, 0.99);
    const max = sorted.length ? sorted[sorted.length - 1] : null;
    const metrics = {
        frames: frames.length,
        averageFrameMs: avg === null ? null : round(avg),
        p95FrameMs: p95 === null ? null : round(p95),
        p99FrameMs: p99 === null ? null : round(p99),
        maxFrameMs: max === null ? null : round(max),
        fps: avg && avg > 0 ? round(1000 / avg, 1) : null,
        low1Fps: p99 && p99 > 0 ? round(1000 / p99, 1) : null,
    };
    const issues = [];
    const perf = (severity, message, suggestion, evidence) => {
        issues.push({ category: "performance", severity, message, suggestion, evidence });
    };
    if (avg !== null && avg > 33.4) {
        perf("error", `average frame time ${metrics.averageFrameMs} ms is below 30 fps`, "Lower the quality preset or tier, then re-measure frame times; check draw calls, shadows and post-processing first.", `averageFrameMs=${metrics.averageFrameMs}`);
    }
    else if (avg !== null && avg > 16.7) {
        perf("warning", `average frame time ${metrics.averageFrameMs} ms misses 60 fps`, "Try the next lower quality tier or reduce shadow and post-processing cost; profile before and after.", `averageFrameMs=${metrics.averageFrameMs}`);
    }
    if (p95 !== null && p95 > 33.4) {
        perf("warning", `95% of frames take up to ${metrics.p95FrameMs} ms`, "Hitches dominate: look for asset loads, shader compiles, GC pauses or physics spikes on the slow frames; preload and warm up before play.", `p95FrameMs=${metrics.p95FrameMs}`);
    }
    if (avg !== null && p95 !== null && avg > 0 && p95 > avg * 2.5) {
        perf("warning", `frame time spikes: p95 ${metrics.p95FrameMs} ms is over 2.5x the average ${metrics.averageFrameMs} ms`, "Steady-state average hides hitches. Smooth the spikes (streaming, pooling, fewer one-frame allocations) rather than lowering quality alone.", `average=${metrics.averageFrameMs},p95=${metrics.p95FrameMs}`);
    }
    const gpuFrames = (sample.gpuMs ?? []).filter((n) => Number.isFinite(n) && n >= 0);
    const gpuP95 = percentile([...gpuFrames].sort((a, b) => a - b), 0.95);
    if (gpuP95 !== null && gpuP95 > 16.7) {
        perf("warning", `GPU frame time p95 is ${round(gpuP95)} ms`, "GPU-bound: lower resolution scale or shadows, cut particle overdraw and batch instances (InstanceCuller) to reduce draw calls.", `gpuP95Ms=${round(gpuP95)}`);
    }
    if (typeof sample.drawCalls === "number" && sample.drawCalls > 1000) {
        perf("warning", `${sample.drawCalls} draw calls per frame`, "Merge static meshes and use instancing/batching (render-batching InstanceCuller) to bring draw calls under 1000.", `drawCalls=${sample.drawCalls}`);
    }
    if (typeof sample.triangles === "number" && sample.triangles > 2_000_000) {
        perf("warning", `${sample.triangles} triangles per frame`, "Add LOD levels and cull small/distant meshes; check the LOD hysteresis thresholds.", `triangles=${sample.triangles}`);
    }
    if (typeof sample.bodies === "number" && sample.bodies > 2000) {
        perf("warning", `${sample.bodies} physics bodies in the world`, "Release far bodies or use static colliders and kinematic movement for scenery; the physics world caps bodies and refuses more past its limit.", `bodies=${sample.bodies}`);
    }
    if (typeof sample.memoryMb === "number" && sample.memoryMb > 1500) {
        perf("warning", `memory use is ${sample.memoryMb} MB`, "Unload unused assets/textures, release GPU resources on scene change, and check for retained scene copies.", `memoryMb=${sample.memoryMb}`);
    }
    return { metrics, issues };
}
/** Diagnoses a running (or just-stopped) session from its snapshot: errors, scripts, assets and frame timings. */
export function diagnoseRuntime(snapshot) {
    const errors = [...(snapshot.errors ?? [])];
    for (const asset of snapshot.missingAssets ?? [])
        errors.push(`missing asset: ${asset}`);
    const issues = diagnoseFailures({ errors, diagnostics: snapshot.scriptDiagnostics });
    const performance = analyzePerformance(snapshot);
    const all = [...issues, ...performance.issues];
    const rank = { error: 0, warning: 1, info: 2 };
    all.sort((a, b) => rank[a.severity] - rank[b.severity]);
    return { issues: all, performance };
}
/**
 * Build/test repair: verify, diagnose, ask for fix steps, apply them through the shared registry
 * (approval on every write), verify again. If verification never passes, every fix applied during
 * this repair is undone in reverse order, so a failed repair leaves the scene as it was.
 */
export async function repairLoop(opts) {
    const { registry, client, verify, propose } = opts;
    const maxRounds = Math.max(1, opts.maxRounds ?? 2);
    const applied = [];
    const history = [];
    let issues = [];
    let error;
    let declined = false;
    let round = 0;
    const rollback = async () => {
        if (opts.rollbackOnFailure === false)
            return 0;
        let count = 0;
        for (let i = applied.length - 1; i >= 0; i--) {
            if (!isSceneWrite(registry, applied[i].tool))
                continue;
            const undone = await registry.undo(client);
            if (undone.ok)
                count++;
            else
                break;
        }
        return count;
    };
    while (round < maxRounds) {
        round++;
        const snap = registry.read();
        const result = await verify({ round, scene: snap.scene, version: snap.version, previous: history.slice() });
        history.push(result);
        if (result.ok) {
            return { ok: true, rounds: round, issues: [], applied, rolledBack: 0, version: registry.read().version };
        }
        issues = diagnoseFailures({ errors: result.errors ?? [], diagnostics: result.diagnostics });
        if (issues.length === 0) {
            issues = [{ category: "unknown", severity: "error", message: "verification failed without a reported error", suggestion: "Ask the check to include its error output, then re-run the repair.", evidence: "verification ok=false" }];
        }
        let proposals;
        try {
            proposals = await propose(issues, { round, scene: snap.scene, version: snap.version, errors: result.errors ?? [] });
        }
        catch (err) {
            error = `the fix proposer failed: ${err.message}`;
            break;
        }
        if (!Array.isArray(proposals) || proposals.length === 0) {
            error = "no fix was proposed";
            break;
        }
        const names = entityNames(snap.scene);
        let failed = false;
        for (const step of proposals) {
            if (!step || typeof step.tool !== "string" || !step.input || typeof step.input !== "object") {
                error = "the proposer returned an invalid step";
                failed = true;
                break;
            }
            let input;
            try {
                input = resolveRefs(step.input, names);
            }
            catch (err) {
                error = err.message;
                failed = true;
                break;
            }
            const res = await registry.call(client, step.tool, input);
            if (!res.ok) {
                error = res.error?.message ?? "fix step failed";
                declined = res.error?.code === "not_approved";
                failed = true;
                break;
            }
            if (isSceneWrite(registry, step.tool))
                applied.push({ tool: step.tool, round });
            // Later steps in the same fix can refer to entities created by earlier ones.
            for (const [name, id] of entityNames(registry.read().scene))
                if (!names.has(name))
                    names.set(name, id);
        }
        if (failed)
            break;
    }
    const rolledBack = await rollback();
    return {
        ok: false, rounds: round, issues, applied, rolledBack,
        ...(declined ? { declined: true } : {}),
        ...(error ? { error } : {}),
        version: registry.read().version,
    };
}
/** Turns runtime evidence into a short prioritised brief (top issues and what to try next). */
export function assistDebugging(snapshot, opts = {}) {
    const { issues } = diagnoseRuntime(snapshot);
    const max = Math.max(1, opts.max ?? 5);
    const top = issues.slice(0, max);
    const nextSteps = [];
    for (const issue of top)
        if (!nextSteps.includes(issue.suggestion))
            nextSteps.push(issue.suggestion);
    if (!top.length)
        nextSteps.push("No problems were detected in the supplied evidence. Collect more logs or add frame timings if something still feels wrong.");
    const lines = [];
    lines.push(top.length ? `${issues.length} issue${issues.length === 1 ? "" : "s"} found; showing ${top.length}:` : "No issues found.");
    top.forEach((issue, i) => lines.push(`${i + 1}. [${issue.severity}/${issue.category}] ${issue.message}`));
    if (top.length)
        lines.push(`First step: ${nextSteps[0]}`);
    return { summary: lines.join("\n"), issues: top, nextSteps };
}
