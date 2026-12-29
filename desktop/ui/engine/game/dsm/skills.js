export class SkillRegistry {
    constructor() {
        this.skills = new Map();
    }
    register(skill) {
        const key = skill.name.trim();
        if (!key)
            throw new Error('skill name is required');
        if (this.skills.has(key))
            throw new Error(`skill already registered: ${key}`);
        this.skills.set(key, { ...skill, name: key });
    }
    get(name) { return this.skills.get(name); }
    list() { return [...this.skills.values()].sort((a, b) => a.name.localeCompare(b.name)); }
    search(query) {
        const q = query.toLowerCase();
        return this.list().filter(s => `${s.name} ${s.description} ${s.instructions}`.toLowerCase().includes(q));
    }
}
