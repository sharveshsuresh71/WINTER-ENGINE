import { type InstalledPlugin } from "./plugins.js";
export declare const BUNDLED_SKILLS: string;
export declare const SKILLS_VERSION = "bundled-2026-12";
export interface SkillsRecord {
    source: string;
    version: string;
    path: string;
}
export interface Manifest {
    name: string;
    engine: string;
    physics: {
        backend: string;
        library: string;
        license: string;
    };
    skills: SkillsRecord | null;
    plugins: InstalledPlugin[];
}
export interface CreateOptions {
    name?: string;
    withSkills?: boolean;
    withPlugins?: boolean;
    physics?: string;
}
export declare function createProject(dir: string, { name, withSkills, withPlugins, physics }?: CreateOptions): Promise<Manifest>;
export declare function copySkills(root: string, from?: string): Promise<string>;
export declare function updateSkills(root: string, from?: string): Promise<SkillsRecord>;
