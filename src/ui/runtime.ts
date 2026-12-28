import { buildDrawList, layoutUi, UiInteraction, type DrawContext, type Measurer, type UiNode } from "./ui.js";
import { UiRenderer } from "./ui-renderer.js";

/** Binds the same authored UI tree to a game canvas in editor Play or exported runtime. */
export class UiCanvasRuntime {
  readonly interaction = new UiInteraction();
  private disposed = false;
  private readonly pointerMove = (e: PointerEvent) => { const p = this.point(e); this.interaction.pointerMove(p.x, p.y); };
  private readonly pointerDown = (e: PointerEvent) => { const p = this.point(e); this.interaction.pointerDown(p.x, p.y); };
  private readonly pointerUp = (e: PointerEvent) => { const p = this.point(e); this.interaction.pointerUp(p.x, p.y); };
  private readonly keyDown = (e: KeyboardEvent) => { if (e.key === "Backspace") { this.interaction.backspace(); e.preventDefault(); } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) this.interaction.typeText(e.key); };
  constructor(private readonly canvas: HTMLCanvasElement, private readonly renderer: UiRenderer, private readonly root: UiNode, private readonly measurer: Measurer, private readonly context: DrawContext, private readonly onEvent: (event: ReturnType<UiInteraction["drain"]>[number]) => void = () => {}) {
    canvas.tabIndex = canvas.tabIndex >= 0 ? canvas.tabIndex : 0;
    canvas.addEventListener("pointermove", this.pointerMove); canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp); canvas.addEventListener("keydown", this.keyDown);
  }
  private point(e: PointerEvent): { x: number; y: number } { const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX-r.left) * this.canvas.width/r.width, y: (e.clientY-r.top) * this.canvas.height/r.height }; }
  render(): void {
    if (this.disposed) throw new Error("UI runtime is disposed");
    const w = this.canvas.clientWidth || this.canvas.width, h = this.canvas.clientHeight || this.canvas.height;
    const nodes = layoutUi(this.root, { w, h }, this.measurer); this.interaction.setLayout(nodes);
    this.renderer.draw(buildDrawList(nodes, this.interaction, this.context), { w, h });
    for (const event of this.interaction.drain()) this.onEvent(event);
  }
  dispose(): void { if (this.disposed) return; this.disposed = true; this.canvas.removeEventListener("pointermove", this.pointerMove); this.canvas.removeEventListener("pointerdown", this.pointerDown); this.canvas.removeEventListener("pointerup", this.pointerUp); this.canvas.removeEventListener("keydown", this.keyDown); }
}
