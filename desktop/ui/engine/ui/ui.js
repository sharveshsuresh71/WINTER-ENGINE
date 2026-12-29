// 2D UI model: a tree of panels, buttons, labels, images and text inputs. This file has three pure parts,
// so each runs in Node: layout (anchors, offsets, padding, stacks), interaction (pointer hover, press and
// click, focus and text entry), and the draw list that the WebGL renderer draws (see ui-renderer.ts).
import { layoutText } from "./font.js";
const BUTTON_PADDING = 8;
function anchorPoint(r, anchor) {
    const ax = anchor[1] === "c" || anchor[1] === "m" ? 0.5 : anchor[1] === "r" ? 1 : 0;
    const ay = anchor[0] === "m" ? 0.5 : anchor[0] === "b" ? 1 : 0;
    return { x: r.x + r.w * ax, y: r.y + r.h * ay };
}
function anchorFraction(anchor) {
    const fx = anchor[1] === "c" || anchor[1] === "m" ? 0.5 : anchor[1] === "r" ? 1 : 0;
    const fy = anchor[0] === "m" ? 0.5 : anchor[0] === "b" ? 1 : 0;
    return { fx, fy };
}
function validateTree(node, seen) {
    if (!node || typeof node.id !== "string" || node.id === "")
        throw new Error("every UI node needs a non-empty id");
    if (seen.has(node.id))
        throw new Error(`UI node id "${node.id}" is used more than once`);
    seen.add(node.id);
    if (!["panel", "button", "label", "image", "input"].includes(node.kind))
        throw new Error(`UI node "${node.id}" has unknown kind "${node.kind}"`);
    if (node.anchor !== undefined && !/^[tmb][lcr]$/.test(node.anchor))
        throw new Error(`UI node "${node.id}" has unknown anchor "${node.anchor}"`);
    for (const k of ["x", "y", "w", "h", "gap", "padding"]) {
        const v = node[k];
        if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v)))
            throw new Error(`UI node "${node.id}" ${k} must be a finite number`);
    }
    if (node.w !== undefined && node.w < 0)
        throw new Error(`UI node "${node.id}" width must not be negative`);
    if (node.h !== undefined && node.h < 0)
        throw new Error(`UI node "${node.id}" height must not be negative`);
    for (const c of node.children ?? [])
        validateTree(c, seen);
}
/**
 * Lays out the tree inside a viewport. Every visible node gets a rectangle. Hidden nodes and their
 * children are skipped. Returns nodes in draw order.
 */
export function layoutUi(root, viewport, measurer) {
    validateTree(root, new Set());
    const out = [];
    const place = (node, parentRect, inStack, stackOffset) => {
        if (node.visible === false)
            return;
        const natural = measurer.measure(node);
        const hasText = (node.kind === "label" || node.kind === "button" || node.kind === "input") && !!node.text;
        const pad = node.kind === "button" ? BUTTON_PADDING : 0;
        // A button or input with text is sized to its text plus padding, unless the size is set.
        const autoW = natural.w + (hasText ? pad * 2 : 0);
        const autoH = natural.h + (hasText ? pad * 2 : 0);
        // Without an explicit size, a node with text or in a stack is sized to its content. Any other node
        // fills its parent's content box, so the root fills the viewport and a panel can hold its children.
        const fill = !inStack && !hasText;
        const w = node.w ?? (fill ? parentRect.w : autoW);
        const h = node.h ?? (fill ? parentRect.h : autoH);
        let rect;
        if (inStack) {
            rect = { x: stackOffset.x, y: stackOffset.y, w, h };
        }
        else {
            const anchor = node.anchor ?? "tl";
            const p = anchorPoint(parentRect, anchor);
            const { fx, fy } = anchorFraction(anchor);
            rect = { x: p.x - fx * w + (node.x ?? 0), y: p.y - fy * h + (node.y ?? 0), w, h };
        }
        out.push({ id: node.id, kind: node.kind, rect, node, order: out.length });
        const content = {
            x: rect.x + (node.padding ?? 0),
            y: rect.y + (node.padding ?? 0),
            w: rect.w - 2 * (node.padding ?? 0),
            h: rect.h - 2 * (node.padding ?? 0),
        };
        const kids = (node.children ?? []).filter((c) => c.visible !== false);
        if (node.stack && kids.length) {
            const gap = node.gap ?? 0;
            let cursor = node.stack === "v" ? content.y : content.x;
            for (const child of kids) {
                const size = measurer.measure(child);
                const cw = child.w ?? size.w;
                const ch = child.h ?? size.h;
                const at = node.stack === "v" ? { x: content.x, y: cursor } : { x: cursor, y: content.y };
                place(child, content, true, at);
                cursor += (node.stack === "v" ? ch : cw) + gap;
            }
        }
        else {
            for (const child of kids)
                place(child, content, false, { x: 0, y: 0 });
        }
    };
    place(root, { x: 0, y: 0, w: viewport.w, h: viewport.h }, false, { x: 0, y: 0 });
    return out;
}
/** Hit test: the topmost laid-out node that contains the point, or null. */
export function hitTest(nodes, x, y) {
    for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const r = n.rect;
        if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h)
            return n;
    }
    return null;
}
/**
 * Pointer and keyboard interaction over a laid-out tree. Buttons fire "click" when the press and the
 * release are both on the same enabled button. Inputs take focus on press, and then take typed text.
 */
export class UiInteraction {
    constructor() {
        this.nodes = [];
        this.hovered = null;
        this.pressed = null;
        this.focused = null;
        this.values = new Map();
        this.queue = [];
    }
    setLayout(nodes) {
        this.nodes = nodes;
        for (const n of nodes) {
            if (n.kind === "input" && !this.values.has(n.id))
                this.values.set(n.id, n.node.text ?? "");
        }
        if (this.focused && !nodes.some((n) => n.id === this.focused))
            this.setFocus(null);
    }
    value(id) { return this.values.get(id); }
    focus() { return this.focused; }
    hover() { return this.hovered; }
    pressedId() { return this.pressed; }
    isPressed(id) { return this.pressed === id; }
    drain() {
        const out = this.queue;
        this.queue = [];
        return out;
    }
    interactive(n) {
        return !!n && n.node.enabled !== false && (n.kind === "button" || n.kind === "input");
    }
    pointerMove(x, y) {
        const hit = hitTest(this.nodes, x, y);
        const id = hit ? hit.id : null;
        if (id !== this.hovered) {
            this.hovered = id;
            this.queue.push({ type: "hover", id });
        }
    }
    pointerDown(x, y) {
        const hit = hitTest(this.nodes, x, y);
        if (!hit) {
            this.setFocus(null);
            return;
        }
        if (this.interactive(hit)) {
            this.pressed = hit.id;
            this.queue.push({ type: "press", id: hit.id });
        }
        if (hit.kind === "input" && hit.node.enabled !== false)
            this.setFocus(hit.id);
        else if (!this.interactive(hit))
            this.setFocus(null);
    }
    pointerUp(x, y) {
        const hit = hitTest(this.nodes, x, y);
        const pressedId = this.pressed;
        this.pressed = null;
        if (pressedId && hit && hit.id === pressedId && this.interactive(hit) && hit.kind === "button") {
            this.queue.push({ type: "click", id: pressedId });
        }
    }
    /** Typed text goes to the focused input. Control characters are ignored. */
    typeText(text) {
        if (!this.focused)
            return;
        const node = this.nodes.find((n) => n.id === this.focused);
        if (!node || node.node.enabled === false)
            return;
        const printable = Array.from(text).filter((c) => c.codePointAt(0) >= 32 && c !== "\u007f").join("");
        if (printable === "")
            return;
        const next = (this.values.get(this.focused) ?? "") + printable;
        this.values.set(this.focused, next);
        this.queue.push({ type: "change", id: this.focused, value: next });
    }
    /** Backspace removes the last character of the focused input. */
    backspace() {
        if (!this.focused)
            return;
        const current = this.values.get(this.focused) ?? "";
        if (current === "")
            return;
        const next = Array.from(current).slice(0, -1).join("");
        this.values.set(this.focused, next);
        this.queue.push({ type: "change", id: this.focused, value: next });
    }
    setFocus(id) {
        if (id === this.focused)
            return;
        this.focused = id;
        this.queue.push({ type: "focus", id });
    }
}
const WHITE = [1, 1, 1, 1];
const BUTTON_COLORS = { normal: [0.25, 0.42, 0.66, 1], hover: [0.33, 0.52, 0.8, 1], pressed: [0.16, 0.3, 0.5, 1], disabled: [0.3, 0.3, 0.3, 1] };
const PANEL_COLOR = [0.13, 0.15, 0.19, 0.92];
const INPUT_COLOR = [0.95, 0.95, 0.95, 1];
const FOCUS_COLOR = [0.3, 0.6, 1, 1];
const TEXT_COLOR = [1, 1, 1, 1];
const INPUT_TEXT = [0.1, 0.1, 0.1, 1];
function textItems(ctx, fontKey, text, box, color, centre, owner) {
    if (!fontKey) {
        ctx.report(`${owner}: text has no font`);
        return [];
    }
    const font = ctx.fonts.get(fontKey);
    if (!font) {
        ctx.report(`${owner}: font "${fontKey}" is not loaded`);
        return [];
    }
    const lay = layoutText(font, text, { maxWidth: box.w });
    if (lay.substitutions > 0)
        ctx.report(`${owner}: ${lay.substitutions} character(s) not in font "${fontKey}" were drawn as "?"`);
    const ox = centre ? box.x + (box.w - lay.width) / 2 : box.x;
    const oy = centre ? box.y + (box.h - lay.height) / 2 : box.y;
    return lay.glyphs.filter((g) => g.width > 0 && g.height > 0).map((g) => ({
        kind: "glyph",
        texture: ctx.fontPageKey(fontKey, g.page),
        x: ox + g.x, y: oy + g.y, w: g.width, h: g.height,
        u0: g.u0, v0: g.v0, u1: g.u1, v1: g.v1, color,
    }));
}
/** Draw items for the laid-out tree, in draw order, with state-dependent button and input colours. */
export function buildDrawList(nodes, inter, ctx) {
    const items = [];
    for (const n of nodes) {
        const r = n.rect;
        const node = n.node;
        const disabled = node.enabled === false;
        if (n.kind === "panel") {
            items.push({ kind: "rect", x: r.x, y: r.y, w: r.w, h: r.h, color: node.color ?? PANEL_COLOR });
        }
        else if (n.kind === "button") {
            const base = node.color ?? BUTTON_COLORS.normal;
            const color = disabled ? BUTTON_COLORS.disabled
                : inter.isPressed(n.id) ? BUTTON_COLORS.pressed
                    : inter.hover() === n.id ? (node.color ?? BUTTON_COLORS.hover) : base;
            items.push({ kind: "rect", x: r.x, y: r.y, w: r.w, h: r.h, color });
            if (node.text)
                items.push(...textItems(ctx, node.font, node.text, r, disabled ? [0.7, 0.7, 0.7, 1] : TEXT_COLOR, true, `button "${n.id}"`));
        }
        else if (n.kind === "label") {
            if (node.text)
                items.push(...textItems(ctx, node.font, node.text, r, node.color ?? TEXT_COLOR, false, `label "${n.id}"`));
        }
        else if (n.kind === "image") {
            if (node.image) {
                items.push({ kind: "glyph", texture: node.image, x: r.x, y: r.y, w: r.w, h: r.h, u0: 0, v0: 0, u1: 1, v1: 1, color: node.color ?? WHITE });
            }
            else {
                ctx.report(`image "${n.id}" has no texture key`);
            }
        }
        else if (n.kind === "input") {
            items.push({ kind: "rect", x: r.x, y: r.y, w: r.w, h: r.h, color: disabled ? [0.6, 0.6, 0.6, 1] : INPUT_COLOR });
            if (inter.focus() === n.id) {
                const t = 2;
                items.push({ kind: "rect", x: r.x - t, y: r.y - t, w: r.w + 2 * t, h: t, color: FOCUS_COLOR });
                items.push({ kind: "rect", x: r.x - t, y: r.y + r.h, w: r.w + 2 * t, h: t, color: FOCUS_COLOR });
                items.push({ kind: "rect", x: r.x - t, y: r.y, w: t, h: r.h, color: FOCUS_COLOR });
                items.push({ kind: "rect", x: r.x + r.w, y: r.y, w: t, h: r.h, color: FOCUS_COLOR });
            }
            const value = inter.value(n.id) ?? "";
            if (value)
                items.push(...textItems(ctx, node.font, value, { x: r.x + BUTTON_PADDING, y: r.y, w: r.w - 2 * BUTTON_PADDING, h: r.h }, INPUT_TEXT, false, `input "${n.id}"`));
        }
    }
    return items;
}
