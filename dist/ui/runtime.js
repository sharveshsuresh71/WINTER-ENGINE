import { buildDrawList, layoutUi, UiInteraction } from "./ui.js";
/** Binds the same authored UI tree to a game canvas in editor Play or exported runtime. */
export class UiCanvasRuntime {
    constructor(canvas, renderer, root, measurer, context, onEvent = () => { }) {
        this.canvas = canvas;
        this.renderer = renderer;
        this.root = root;
        this.measurer = measurer;
        this.context = context;
        this.onEvent = onEvent;
        this.interaction = new UiInteraction();
        this.disposed = false;
        this.pointerMove = (e) => { const p = this.point(e); this.interaction.pointerMove(p.x, p.y); };
        this.pointerDown = (e) => { const p = this.point(e); this.interaction.pointerDown(p.x, p.y); };
        this.pointerUp = (e) => { const p = this.point(e); this.interaction.pointerUp(p.x, p.y); };
        this.keyDown = (e) => { if (e.key === "Backspace") {
            this.interaction.backspace();
            e.preventDefault();
        }
        else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)
            this.interaction.typeText(e.key); };
        canvas.tabIndex = canvas.tabIndex >= 0 ? canvas.tabIndex : 0;
        canvas.addEventListener("pointermove", this.pointerMove);
        canvas.addEventListener("pointerdown", this.pointerDown);
        canvas.addEventListener("pointerup", this.pointerUp);
        canvas.addEventListener("keydown", this.keyDown);
    }
    point(e) { const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.canvas.width / r.width, y: (e.clientY - r.top) * this.canvas.height / r.height }; }
    render() {
        if (this.disposed)
            throw new Error("UI runtime is disposed");
        const w = this.canvas.clientWidth || this.canvas.width, h = this.canvas.clientHeight || this.canvas.height;
        const nodes = layoutUi(this.root, { w, h }, this.measurer);
        this.interaction.setLayout(nodes);
        this.renderer.draw(buildDrawList(nodes, this.interaction, this.context), { w, h });
        for (const event of this.interaction.drain())
            this.onEvent(event);
    }
    dispose() { if (this.disposed)
        return; this.disposed = true; this.canvas.removeEventListener("pointermove", this.pointerMove); this.canvas.removeEventListener("pointerdown", this.pointerDown); this.canvas.removeEventListener("pointerup", this.pointerUp); this.canvas.removeEventListener("keydown", this.keyDown); }
}
