/** Dialogue/event runtime (from DSM). Godot editor integration is not part of this module. */
export type DialogueEvent =
  | { type: 'line'; speaker?: string; text: string }
  | { type: 'choice'; prompt?: string; options: { id: string; text: string; next: string }[] }
  | { type: 'wait'; milliseconds: number }
  | { type: 'end' };

export interface DialogueNode { id: string; events: DialogueEvent[]; next?: string; }

export class DialogueRuntime {
  private nodes = new Map<string, DialogueNode>();
  private cursor = 0;
  private current?: DialogueNode;
  private ended = false;

  constructor(nodes: DialogueNode[], startId: string) {
    for (const n of nodes) {
      if (this.nodes.has(n.id)) throw new Error(`duplicate node: ${n.id}`);
      this.nodes.set(n.id, n);
    }
    this.jump(startId);
  }

  private jump(id: string): void {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`unknown dialogue node: ${id}`);
    this.current = n;
    this.cursor = 0;
  }

  /** Returns the next event; follows `next` links; yields `end` once the graph runs out. */
  next(): DialogueEvent | undefined {
    if (this.ended || !this.current) return undefined;
    // Iterative (not recursive) so long chains of empty nodes cannot overflow the stack.
    for (let guard = 0; guard <= this.nodes.size; guard++) {
      const e = this.current.events[this.cursor++];
      if (e) {
        if (e.type === 'end') this.ended = true;
        return structuredClone(e);
      }
      if (!this.current.next) break;
      this.jump(this.current.next);
    }
    this.ended = true;
    return { type: 'end' };
  }

  choose(optionId: string): void {
    const e = this.current?.events[this.cursor - 1];
    if (!e || e.type !== 'choice') throw new Error('the current event is not a choice');
    const option = e.options.find(o => o.id === optionId);
    if (!option) throw new Error(`unknown choice: ${optionId}`);
    this.jump(option.next);
  }

  get isEnded(): boolean { return this.ended; }
}
