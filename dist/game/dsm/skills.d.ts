/** Typed registry for agent skills (from DSM). Skill instructions are data, never executed. */
export interface Skill {
    name: string;
    description: string;
    sourcePath: string;
    instructions: string;
}
export declare class SkillRegistry {
    private skills;
    register(skill: Skill): void;
    get(name: string): Skill | undefined;
    list(): Skill[];
    search(query: string): Skill[];
}
