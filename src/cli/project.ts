// Project scaffolding. Every new WINTER ENGINE project gets the gamedev agent skills
// by default, recorded in winter.json so later updates can refresh them.
import { mkdir, writeFile, cp, readFile, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { installBundledPlugins, type InstalledPlugin } from "./plugins.js";

const here = dirname(fileURLToPath(import.meta.url));
export const BUNDLED_SKILLS = resolve(here, "..", "..", "skills", "awesome-gamedev-agent-skills");
export const SKILLS_VERSION = "bundled-2026-12";

export interface SkillsRecord {
  source: string;
  version: string;
  path: string;
}

export interface Manifest {
  name: string;
  engine: string;
  physics: { backend: string; library: string; license: string };
  skills: SkillsRecord | null;
  plugins: InstalledPlugin[];
}

export interface CreateOptions {
  name?: string;
  withSkills?: boolean;
  withPlugins?: boolean;
  physics?: string;
}

export async function createProject(dir: string, { name, withSkills = true, withPlugins = true, physics = "jolt" }: CreateOptions = {}): Promise<Manifest> {
  const root = resolve(dir);
  if (existsSync(join(root, "winter.json"))) throw new Error(`winter.json already exists in ${root}`);
  await mkdir(root, { recursive: true });
  const manifest: Manifest = {
    name: name || root.split(/[\\/]/).pop()!,
    engine: "winter-engine",
    physics: { backend: physics, library: "JoltPhysics", license: "MIT" },
    skills: withSkills ? { source: "bundled", version: SKILLS_VERSION, path: "agent-skills" } : null,
    plugins: [],
  };
  await writeFile(join(root, "winter.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  if (withSkills) await copySkills(root);
  if (withPlugins) {
    manifest.plugins = await installBundledPlugins(root);
    await writeFile(join(root, "winter.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }
  return manifest;
}

export async function copySkills(root: string, from: string = BUNDLED_SKILLS): Promise<string> {
  const dest = join(root, "agent-skills");
  await rm(dest, { recursive: true, force: true });
  await cp(from, dest, { recursive: true });
  return dest;
}

export async function updateSkills(root: string, from: string = BUNDLED_SKILLS): Promise<SkillsRecord> {
  const manifest: Manifest = JSON.parse(await readFile(join(root, "winter.json"), "utf8"));
  if (!manifest.skills) throw new Error("This project was created with --no-skills. Run `winter skills add` first.");
  await copySkills(root, from);
  manifest.skills.version = from === BUNDLED_SKILLS ? SKILLS_VERSION : "custom";
  manifest.skills.source = from === BUNDLED_SKILLS ? "bundled" : from;
  await writeFile(join(root, "winter.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return manifest.skills;
}
