// Generation services for Winter projects: speech (Chatterbox), music (ACE-Step), and image-to-3D (TRELLIS.2).
// Each service is a separate program that the user runs; Winter only calls it over HTTP.
// Output files are written inside the project under assets/generated/.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { safeTarget } from "../apply.js";
import { ChatterboxClient } from "../integrations/chatterbox/client.mjs";
import { ACEStepClient } from "../integrations/acestep/client.mjs";
import { TrellisClient } from "../integrations/trellis/client.mjs";
const OUT_DIR = "assets/generated";
/** Service addresses come from the environment. A service is "not configured" until its variable is set. */
export function serviceConfig(env = process.env) {
    return {
        speech: env.WINTER_CHATTERBOX_URL || null,
        music: env.WINTER_ACESTEP_URL || null,
        model3d: env.WINTER_TRELLIS_URL || null,
    };
}
function requireService(cfg, key, envName) {
    if (!cfg[key])
        throw new Error(`${key} service is not configured: set ${envName} to the server address`);
    return cfg[key];
}
/** Picks the output file name inside assets/generated. Only a bare file name is allowed. */
function outputPath(out, kind, ext) {
    const name = out ?? `${kind}-${Date.now()}${ext}`;
    if (basename(name) !== name || !/^[A-Za-z0-9._-]+$/.test(name)) {
        throw new Error(`output name must be a plain file name (letters, digits, . _ -): ${out}`);
    }
    const rel = `${OUT_DIR}/${name.endsWith(ext) ? name : name + ext}`;
    return rel;
}
async function save(project, rel, bytes) {
    const target = safeTarget(project, rel); // rejects anything that escapes the project
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    return rel;
}
export async function generateSpeech(project, { text, out, voicePrompt, exaggeration } = {}, cfg = serviceConfig()) {
    const url = requireService(cfg, "speech", "WINTER_CHATTERBOX_URL");
    const rel = outputPath(out, "speech", ".wav"); // check the name before any work is done
    const client = new ChatterboxClient({ baseUrl: url });
    const bytes = await client.synthesize({ text, voicePrompt, exaggeration });
    return { path: await save(project, rel, bytes), format: "wav" };
}
export async function generateMusic(project, { prompt, lyrics, duration, format = "mp3", seed, out } = {}, cfg = serviceConfig()) {
    const url = requireService(cfg, "music", "WINTER_ACESTEP_URL");
    const rel = outputPath(out, "music", "." + format);
    const client = new ACEStepClient({ baseUrl: url });
    const result = await client.generate({ prompt, lyrics, duration, format, seed });
    return { path: await save(project, rel, result.audio), format, seed: result.seed };
}
export async function generateModel3D(project, { image, seed = 42, out } = {}, cfg = serviceConfig()) {
    const url = requireService(cfg, "model3d", "WINTER_TRELLIS_URL");
    if (typeof image !== "string" || !image)
        throw new Error("image is required: a project-relative path to a PNG or JPEG");
    const rel = outputPath(out, "model", ".glb");
    const client = new TrellisClient({ baseUrl: url });
    const bytes = await readFile(safeTarget(project, image));
    const glb = await client.generate({ image: bytes, seed });
    return { path: await save(project, rel, glb), format: "glb" };
}
export const GENERATION_TOOLS = [
    {
        name: "winter_generate_speech",
        description: "Synthesize speech from text with the Chatterbox service. Saves a WAV under assets/generated/.",
        inputSchema: {
            type: "object",
            properties: {
                text: { type: "string" },
                out: { type: "string", description: "optional file name, e.g. intro.wav" },
                voicePrompt: { type: "string", description: "optional project-relative reference audio" },
                exaggeration: { type: "number" },
            },
            required: ["text"],
            additionalProperties: false,
        },
    },
    {
        name: "winter_generate_music",
        description: "Generate music from a prompt with the ACE-Step service. Saves an audio file under assets/generated/.",
        inputSchema: {
            type: "object",
            properties: {
                prompt: { type: "string" },
                lyrics: { type: "string" },
                duration: { type: "number", description: "seconds, 10 to 600" },
                format: { type: "string", enum: ["mp3", "wav"] },
                seed: { type: "integer" },
                out: { type: "string" },
            },
            required: ["prompt"],
            additionalProperties: false,
        },
    },
    {
        name: "winter_generate_3d",
        description: "Turn a project image into a 3D model (GLB) with the TRELLIS.2 service. Saves under assets/generated/.",
        inputSchema: {
            type: "object",
            properties: {
                image: { type: "string", description: "project-relative path to a PNG or JPEG" },
                seed: { type: "integer" },
                out: { type: "string" },
            },
            required: ["image"],
            additionalProperties: false,
        },
    },
];
/** Dispatches a winter_generate_* tool call. Returns null for names it does not handle. */
export async function callGeneration(project, name, args = {}, cfg = serviceConfig()) {
    if (name === "winter_generate_speech")
        return generateSpeech(project, args, cfg);
    if (name === "winter_generate_music")
        return generateMusic(project, args, cfg);
    if (name === "winter_generate_3d")
        return generateModel3D(project, args, cfg);
    return null;
}
