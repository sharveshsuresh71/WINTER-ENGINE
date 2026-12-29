export class DialogueRuntime {
    constructor(nodes, startId) {
        this.nodes = new Map();
        this.cursor = 0;
        this.ended = false;
        for (const n of nodes) {
            if (this.nodes.has(n.id))
                throw new Error(`duplicate node: ${n.id}`);
            this.nodes.set(n.id, n);
        }
        this.jump(startId);
    }
    jump(id) {
        const n = this.nodes.get(id);
        if (!n)
            throw new Error(`unknown dialogue node: ${id}`);
        this.current = n;
        this.cursor = 0;
    }
    /** Returns the next event; follows `next` links; yields `end` once the graph runs out. */
    next() {
        if (this.ended || !this.current)
            return undefined;
        // Iterative (not recursive) so long chains of empty nodes cannot overflow the stack.
        for (let guard = 0; guard <= this.nodes.size; guard++) {
            const e = this.current.events[this.cursor++];
            if (e) {
                if (e.type === 'end')
                    this.ended = true;
                return structuredClone(e);
            }
            if (!this.current.next)
                break;
            this.jump(this.current.next);
        }
        this.ended = true;
        return { type: 'end' };
    }
    choose(optionId) {
        const e = this.current?.events[this.cursor - 1];
        if (!e || e.type !== 'choice')
            throw new Error('the current event is not a choice');
        const option = e.options.find(o => o.id === optionId);
        if (!option)
            throw new Error(`unknown choice: ${optionId}`);
        this.jump(option.next);
    }
    get isEnded() { return this.ended; }
}
