/** Typed registry for agent skills (from DSM). Skill instructions are data, never executed. */
export interface Skill { name: string; description: string; sourcePath: string; instructions: string; }

export class SkillRegistry {
  private skills = new Map<string, Skill>();

  register(skill: Skill): void {
    const key = skill.name.trim();
    if (!key) throw new Error('skill name is required');
    if (this.skills.has(key)) throw new Error(`skill already registered: ${key}`);
    this.skills.set(key, { ...skill, name: key });
  }

  get(name: string): Skill | undefined { return this.skills.get(name); }

  list(): Skill[] { return [...this.skills.values()].sort((a, b) => a.name.localeCompare(b.name)); }

  search(query: string): Skill[] {
    const q = query.toLowerCase();
    return this.list().filter(s => `${s.name} ${s.description} ${s.instructions}`.toLowerCase().includes(q));
  }
}
