#!/usr/bin/env node
// Winter Engine CLI.
//   winter providers
//   winter setup <claude-desktop|opencode|chatgpt-web> [--project DIR] [--local ollama|lm-studio|llama.cpp] [--out DIR]
//   winter prompt "<task>"          write a ChatGPT prompt pack
//   winter apply <reply.md> [--project DIR]
//   winter mcp [--project DIR]      start the MCP-style stdio endpoint
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PROVIDERS, getProvider } from "../src/providers.js";
import { claudeDesktopConfig, opencodeConfig, chatgptPromptPack } from "../src/configs.js";
import { parseReply, applyFiles } from "../src/apply.js";
import { VERSION } from "../src/version.js";
import { startStdioServer } from "../src/mcp.js";
import { createProject, updateSkills, copySkills, BUNDLED_SKILLS } from "../src/project.js";

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = true;
      else { flags[key] = next; i++; }
    } else positional.push(a);
  }
  return { flags, positional };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { flags, positional } = parseArgs(rest);
  const project = resolve(flags.project || process.cwd());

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
      if (provider.id === "claude-desktop") out = claudeDesktopConfig(project);
      else if (provider.id === "opencode") out = opencodeConfig(project, { localModel: flags.local || "ollama" });
      else throw new Error("chatgpt-web has no config. Use `winter prompt \"<task>\"` instead.");
      const dir = resolve(flags.out || join(project, "winter-out"));
      await mkdir(dir, { recursive: true });
      const path = join(dir, out.file);
      await writeFile(path, out.content + "\n", "utf8");
      console.log(`Wrote ${path}\n${out.note}`);
      return;
    }
    case "prompt": {
      const task = positional.join(" ").trim();
      if (!task) throw new Error('Usage: winter prompt "<task>"');
      const pack = chatgptPromptPack(task);
      const dir = resolve(flags.out || join(project, "winter-out"));
      await mkdir(dir, { recursive: true });
      const path = join(dir, pack.file);
      await writeFile(path, pack.content + "\n", "utf8");
      console.log(`Wrote ${path}\n${pack.note}`);
      return;
    }
    case "apply": {
      if (!positional[0]) throw new Error("Usage: winter apply <reply.md>");
      const text = await readFile(resolve(positional[0]), "utf8");
      const written = await applyFiles(project, parseReply(text));
      console.log(`Applied ${written.length} file(s):\n${written.map(p => "  " + p).join("\n")}`);
      return;
    }
    case "new": {
      const dir = positional[0];
      if (!dir) throw new Error("Usage: winter new <folder> [--no-skills] [--no-plugins]");
      const m = await createProject(dir, { withSkills: !flags["no-skills"], withPlugins: !flags["no-plugins"] });
      console.log(`Created Winter project "${m.name}" in ${resolve(dir)}\n` +
        `Physics: Jolt Physics (MIT) via WebAssembly\n` +
        (m.skills ? `Gamedev agent skills: ${m.skills.version} (agent-skills/)` : "Skills: none (--no-skills)") + "\n" +
        (m.plugins.length ? `Plugins (source copied to plugins/, not yet loaded by the runtime): ${m.plugins.map(p => p.name).join(", ")}` : "Plugins: none (--no-plugins)"));
      return;
    }
    case "skills": {
      const sub = positional[0];
      if (sub === "add") { await copySkills(project); console.log("Skills added to agent-skills/"); return; }
      if (sub === "update") {
        const info = await updateSkills(project, flags.from ? resolve(flags.from) : BUNDLED_SKILLS);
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
      console.log(`Winter Engine ${VERSION}\nCommands: new, skills, providers, setup, prompt, apply, mcp`);
  }
}

main().catch(err => {
  console.error(`winter: ${err.message}`);
  process.exit(1);
});
