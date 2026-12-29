#!/usr/bin/env node
// WINTER ENGINE CLI.
//   winter providers
//   winter setup <claude-desktop|opencode|chatgpt-web> [--project DIR] [--local ollama|lm-studio|llama.cpp] [--out DIR]
//   winter models [provider]        discover local Ollama/LM Studio/llama.cpp models
//   winter ask "<task>" --model ID  ask a local model with read-only project MCP tools
//   winter prompt "<task>"          write a legacy ChatGPT prompt pack
//   winter apply <reply.md> [--project DIR]
//   winter new <folder> [--no-skills] [--no-plugins]
//   winter skills add | update [--from DIR]
//   winter mcp [--project DIR]      start the MCP-style stdio endpoint
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PROVIDERS, getProvider } from "./providers.js";
import { claudeDesktopConfig, opencodeConfig, chatgptPromptPack, chatgptMcpSetup } from "./configs.js";
import { parseReply, applyFiles } from "./apply.js";
import { VERSION } from "./version.js";
import { startStdioServer } from "./mcp.js";
import { createProject, updateSkills, copySkills, BUNDLED_SKILLS } from "./project.js";
import { discoverLocalModels, runLocalAgent } from "./local-ai.js";
export function parseArgs(argv) {
    const flags = {};
    const positional = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith("--")) {
            const key = a.slice(2);
            const next = argv[i + 1];
            if (next === undefined || next.startsWith("--"))
                flags[key] = true;
            else {
                flags[key] = next;
                i++;
            }
        }
        else
            positional.push(a);
    }
    return { flags, positional };
}
async function writeConfig(out, dir) {
    await mkdir(dir, { recursive: true });
    const path = join(dir, out.file);
    await writeFile(path, out.content + "\n", "utf8");
    return path;
}
async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    const { flags, positional } = parseArgs(rest);
    const project = resolve(typeof flags.project === "string" ? flags.project : process.cwd());
    const str = (v) => (typeof v === "string" ? v : undefined);
    switch (cmd) {
        case "providers": {
            for (const [id, p] of Object.entries(PROVIDERS)) {
                console.log(`${id.padEnd(16)} ${p.label}\n  ${p.summary}`);
            }
            return;
        }
        case "setup": {
            const provider = getProvider(positional[0]);
            let out;
            if (provider.id === "claude-desktop")
                out = claudeDesktopConfig(project);
            else if (provider.id === "opencode")
                out = opencodeConfig(project, { localModel: str(flags.local) || "ollama" });
            else {
                const dir = resolve(str(flags.out) || join(project, "winter-out"));
                for (const file of chatgptMcpSetup(project)) {
                    const path = await writeConfig(file, dir);
                    console.log(`Wrote ${path}\n${file.note}`);
                }
                return;
            }
            const path = await writeConfig(out, resolve(str(flags.out) || join(project, "winter-out")));
            console.log(`Wrote ${path}\n${out.note}`);
            return;
        }
        case "models": {
            const host = positional[0] || str(flags.provider) || "ollama";
            const result = await discoverLocalModels(host, { baseURL: str(flags.url) });
            console.log(`${result.label}: ${result.models.length} model(s) at ${result.baseURL}`);
            for (const model of result.models)
                console.log(`  ${model.id}`);
            if (!result.models.length)
                console.log("  No models found. Download/load a model in your provider, then run this command again.");
            return;
        }
        case "ask": {
            const prompt = positional.join(" ").trim();
            if (!prompt)
                throw new Error('Usage: winter ask "<question>" --provider ollama --model <installed-model>');
            const result = await runLocalAgent({
                host: str(flags.provider) || "ollama",
                baseURL: str(flags.url),
                model: str(flags.model),
                projectRoot: project,
                prompt,
            });
            console.log(result.answer);
            console.log(`\n[${result.host} / ${result.model}; ${result.toolsUsed} read-only tool call(s)]`);
            return;
        }
        case "prompt": {
            const task = positional.join(" ").trim();
            if (!task)
                throw new Error('Usage: winter prompt "<task>"');
            const pack = chatgptPromptPack(task);
            const path = await writeConfig(pack, resolve(str(flags.out) || join(project, "winter-out")));
            console.log(`Wrote ${path}\n${pack.note}`);
            return;
        }
        case "apply": {
            if (!positional[0])
                throw new Error("Usage: winter apply <reply.md>");
            const text = await readFile(resolve(positional[0]), "utf8");
            const written = await applyFiles(project, parseReply(text));
            console.log(`Applied ${written.length} file(s):\n${written.map(p => "  " + p).join("\n")}`);
            return;
        }
        case "new": {
            const dir = positional[0];
            if (!dir)
                throw new Error("Usage: winter new <folder> [--no-skills] [--no-plugins]");
            const m = await createProject(dir, { withSkills: !flags["no-skills"], withPlugins: !flags["no-plugins"] });
            console.log(`Created WINTER ENGINE project "${m.name}" in ${resolve(dir)}\n` +
                `Physics: Jolt Physics (MIT) via WebAssembly\n` +
                (m.skills ? `Gamedev agent skills: ${m.skills.version} (agent-skills/)` : "Skills: none (--no-skills)") + "\n" +
                (m.plugins.length ? `Plugins (source copied to plugins/, not yet loaded by the runtime): ${m.plugins.map(p => p.name).join(", ")}` : "Plugins: none (--no-plugins)"));
            return;
        }
        case "skills": {
            const sub = positional[0];
            if (sub === "add") {
                await copySkills(project);
                console.log("Skills added to agent-skills/");
                return;
            }
            if (sub === "update") {
                const info = await updateSkills(project, str(flags.from) ? resolve(str(flags.from)) : BUNDLED_SKILLS);
                console.log(`Skills updated: ${info.version} from ${info.source}`);
                return;
            }
            throw new Error("Usage: winter skills add | winter skills update [--from DIR]");
        }
        case "mcp": {
            startStdioServer(project);
            return;
        }
        default:
            console.log(`WINTER ENGINE ${VERSION}\nCommands: new, skills, providers, setup, models, ask, prompt, apply, mcp`);
    }
}
main().catch(err => {
    console.error(`winter: ${err.message}`);
    process.exit(1);
});
