// UI core: BMFont parsing and text layout, the layout tree, pointer and keyboard interaction, and the
// draw list. Pure logic compiled from src/ui into dist/ui, run in Node. The WebGL drawing is tested
// separately in a browser (ui-renderer.browser.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBmFont, layoutText, glyphFor, FontError } from "../dist/ui/font.js";
import { layoutUi, hitTest, UiInteraction, buildDrawList } from "../dist/ui/ui.js";

// A small font in the standard BMFont text format. Glyphs are 10x12 cells in a 64x64 page, with kerning
// for "AV". "?" is the fallback glyph and "." is a zero-width-advance glyph sized to 0 (not drawn).
const FONT = `info face="Test" size=12 bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1
common lineHeight=14 base=11 scaleW=64 scaleH=64 pages=1 packed=0
page id=0 file="test_0.png"
chars count=6
char id=63 x=0 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=65 x=10 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=86 x=20 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=32 x=0 y=12 width=0 height=0 xoffset=0 yoffset=0 xadvance=4 page=0 chnl=15
char id=66 x=10 y=12 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=10 x=20 y=12 width=0 height=0 xoffset=0 yoffset=0 xadvance=0 page=0 chnl=15
kernings count=1
kerning first=65 second=86 amount=-2
`;

const font = parseBmFont(FONT, "test.fnt");
const measurer = { measure: (node) => (node.text ? { w: node.text.length * 10, h: 12 } : { w: 0, h: 0 }) };

test("a valid BMFont parses into glyphs, metrics and kerning", () => {
  assert.equal(font.face, "Test");
  assert.equal(font.lineHeight, 14);
  assert.equal(font.glyphs.size, 6);
  assert.equal(font.glyphs.get(65).xadvance, 10);
  assert.equal(font.kerning.get("65,86"), -2);
  assert.equal(font.pages[0].file, "test_0.png");
});

test("malformed or inconsistent BMFont files are refused, and the message names the problem", () => {
  assert.throws(() => parseBmFont("", "empty.fnt"), /empty.fnt is empty/);
  assert.throws(() => parseBmFont(FONT.replace(/^info.*\n/m, ""), "x.fnt"), /no info record/);
  assert.throws(() => parseBmFont(FONT.replace(/^common.*\n/m, ""), "x.fnt"), /no common record/);
  assert.throws(() => parseBmFont(FONT.replace("pages=1", "pages=2"), "x.fnt"), /declares 2 page\(s\) but lists 1/);
  assert.throws(() => parseBmFont(FONT.replace("chars count=6", "chars count=7"), "x.fnt"), /declares 7 character\(s\) but defines 6/);
  assert.throws(() => parseBmFont(FONT.replace("kernings count=1", "kernings count=2"), "x.fnt"), /kerning pair/);
  assert.throws(() => parseBmFont(FONT.replace("page=0 chnl=15\nchar id=66", "page=3 chnl=15\nchar id=66"), "x.fnt"), /uses page 3, which is not listed/);
  assert.throws(() => parseBmFont(FONT.replace("x=10 y=12 width=10", "x=60 y=12 width=10"), "x.fnt"), /lies outside the 64x64 page/);
  assert.throws(() => parseBmFont(FONT.replace("char id=66", "char id=65"), "x.fnt"), /character 65 is defined twice/);
  assert.throws(() => parseBmFont(FONT.replace("char id=63", "char id=62"), "x.fnt"), /no "\?" character/);
  assert.throws(() => parseBmFont(FONT.replace("xadvance=10 page=0 chnl=15\nchar id=65", "xadvance=abc page=0 chnl=15\nchar id=65"), "x.fnt"), /xadvance" must be an integer/);
  assert.throws(() => parseBmFont(FONT.replace('file="test_0.png"', 'file=""'), "x.fnt"), /has no file name/);
});

test("a missing character is drawn as \"?\" and counted, not dropped silently", () => {
  const g = glyphFor(font, 0x4e2d); // a Chinese character this font lacks
  assert.equal(g.substituted, true);
  assert.equal(g.glyph.id, 63);
  const lay = layoutText(font, "A\u4e2d");
  assert.equal(lay.substitutions, 1);
  assert.equal(lay.glyphs.length, 2);
  assert.equal(lay.glyphs[1].substituted, true);
});

test("text advances with xadvance and kerning, and newlines start a new line", () => {
  const av = layoutText(font, "AV");
  assert.equal(av.glyphs[0].x, 0);
  assert.equal(av.glyphs[1].x, 10 - 2, "V is pulled 2 px left by kerning");
  const two = layoutText(font, "A\nB");
  assert.equal(two.lines, 2);
  assert.equal(two.glyphs[1].line, 1);
  assert.equal(two.glyphs[1].y, 14 + 1, "the second line is one line-height down (plus the glyph yoffset)");
  assert.equal(two.height, 28);
});

test("word wrap breaks at spaces and breaks an over-long word between characters", () => {
  const wrapped = layoutText(font, "AA AA", { maxWidth: 25 });
  assert.equal(wrapped.lines, 2, "the second word moves to a new line");
  assert.equal(wrapped.glyphs[2].line, 1);
  const longWord = layoutText(font, "AAAAA", { maxWidth: 25 });
  assert.equal(longWord.lines, 3, "five 10 px characters in a 25 px line need three lines (two per line)");
  for (const g of longWord.glyphs) assert.ok(g.x + g.width <= 25 + 0.001, `glyph at x=${g.x} stays in the line`);
});

test("texture coordinates come from the page size", () => {
  const g = layoutText(font, "A").glyphs[0];
  assert.equal(g.u0, 10 / 64);
  assert.equal(g.v1, 12 / 64);
});

test("anchors, offsets and padding place nodes inside the viewport and their parent", () => {
  const root = {
    id: "root", kind: "panel", children: [
      { id: "centred", kind: "panel", anchor: "mc", w: 100, h: 50 },
      { id: "corner", kind: "panel", anchor: "br", x: -10, y: -10, w: 20, h: 20 },
      { id: "outer", kind: "panel", anchor: "tl", x: 5, y: 5, w: 200, h: 200, padding: 10, children: [
        { id: "inner", kind: "panel", anchor: "tl", x: 1, y: 2, w: 30, h: 30 },
      ] },
    ],
  };
  const nodes = Object.fromEntries(layoutUi(root, { w: 400, h: 300 }, measurer).map((n) => [n.id, n.rect]));
  assert.deepEqual(nodes.centred, { x: 150, y: 125, w: 100, h: 50 });
  assert.deepEqual(nodes.corner, { x: 370, y: 270, w: 20, h: 20 });
  assert.deepEqual(nodes.inner, { x: 5 + 10 + 1, y: 5 + 10 + 2, w: 30, h: 30 });
});

test("a vertical stack places children in order with the gap, and ignores their anchors", () => {
  const root = {
    id: "root", kind: "panel", w: 300, h: 300, padding: 4, stack: "v", gap: 6, children: [
      { id: "a", kind: "panel", w: 50, h: 20, anchor: "br", x: 99 },
      { id: "b", kind: "panel", w: 50, h: 30 },
      { id: "hidden", kind: "panel", w: 50, h: 30, visible: false },
      { id: "c", kind: "panel", w: 50, h: 10 },
    ],
  };
  const byId = Object.fromEntries(layoutUi(root, { w: 300, h: 300 }, measurer).map((n) => [n.id, n.rect]));
  assert.equal(byId.a.y, 4);
  assert.equal(byId.b.y, 4 + 20 + 6);
  assert.equal(byId.hidden, undefined, "hidden nodes get no rectangle");
  assert.equal(byId.c.y, 4 + 20 + 6 + 30 + 6);
});

test("a button with text is sized to the text plus padding", () => {
  const root = { id: "root", kind: "panel", children: [{ id: "ok", kind: "button", text: "OK", font: "test" }] };
  const ok = layoutUi(root, { w: 200, h: 200 }, measurer).find((n) => n.id === "ok");
  assert.equal(ok.rect.w, 2 * 10 + 16);
  assert.equal(ok.rect.h, 12 + 16);
});

test("layout refuses duplicate ids, unknown kinds, bad anchors and negative sizes", () => {
  const dup = { id: "r", kind: "panel", children: [{ id: "r", kind: "panel" }] };
  assert.throws(() => layoutUi(dup, { w: 1, h: 1 }, measurer), /used more than once/);
  assert.throws(() => layoutUi({ id: "x", kind: "slider" }, { w: 1, h: 1 }, measurer), /unknown kind/);
  assert.throws(() => layoutUi({ id: "x", kind: "panel", anchor: "zz" }, { w: 1, h: 1 }, measurer), /unknown anchor/);
  assert.throws(() => layoutUi({ id: "x", kind: "panel", w: -5 }, { w: 1, h: 1 }, measurer), /must not be negative/);
  assert.throws(() => layoutUi({ id: "x", kind: "panel", x: NaN }, { w: 1, h: 1 }, measurer), /finite number/);
});

function screen() {
  const root = {
    id: "root", kind: "panel", children: [
      { id: "ok", kind: "button", anchor: "tl", x: 10, y: 10, w: 60, h: 20, text: "OK", font: "test" },
      { id: "off", kind: "button", anchor: "tl", x: 10, y: 40, w: 60, h: 20, text: "No", font: "test", enabled: false },
      { id: "name", kind: "input", anchor: "tl", x: 10, y: 70, w: 100, h: 20, text: "" },
    ],
  };
  const nodes = layoutUi(root, { w: 200, h: 200 }, measurer);
  const inter = new UiInteraction();
  inter.setLayout(nodes);
  return { inter };
}

test("a click fires when press and release are on the same enabled button, and not otherwise", () => {
  const { inter } = screen();
  inter.pointerDown(15, 15);
  inter.pointerUp(15, 15);
  assert.deepEqual(inter.drain().filter((e) => e.type === "click"), [{ type: "click", id: "ok" }]);

  inter.pointerDown(15, 15);
  inter.pointerUp(150, 150);
  assert.equal(inter.drain().some((e) => e.type === "click"), false, "releasing elsewhere is not a click");
});

test("a disabled button does not press or click", () => {
  const { inter } = screen();
  inter.pointerDown(15, 45);
  inter.pointerUp(15, 45);
  assert.equal(inter.drain().some((e) => e.type === "click" || e.type === "press"), false);
});

test("hover events fire when the pointer enters and leaves a node", () => {
  const { inter } = screen();
  inter.pointerMove(15, 15);
  inter.pointerMove(16, 16);
  inter.pointerMove(150, 150);
  const hovers = inter.drain().filter((e) => e.type === "hover");
  assert.deepEqual(hovers, [{ type: "hover", id: "ok" }, { type: "hover", id: "root" }], "leaving the button hovers the panel behind it");
});

test("an input takes focus on press and takes typed text; backspace removes the last character", () => {
  const { inter } = screen();
  inter.pointerDown(20, 80);
  inter.typeText("Ad");
  inter.typeText("\u0007");           // a control character alone is dropped
  assert.equal(inter.value("name"), "Ad");
  inter.backspace();
  assert.equal(inter.value("name"), "A");
  assert.equal(inter.focus(), "name");
  const changes = inter.drain().filter((e) => e.type === "change").map((e) => e.value);
  assert.deepEqual(changes, ["Ad", "A"], "only real edits emit change events");
  inter.pointerDown(150, 150);
  inter.typeText("zzz");
  assert.equal(inter.value("name"), "A", "clicking empty space removes focus, so typing goes nowhere");
});

test("the hit test returns the topmost node", () => {
  const root = { id: "root", kind: "panel", children: [
    { id: "under", kind: "panel", anchor: "tl", w: 100, h: 100 },
    { id: "over", kind: "panel", anchor: "tl", x: 10, y: 10, w: 20, h: 20 },
  ] };
  const nodes = layoutUi(root, { w: 200, h: 200 }, measurer);
  assert.equal(hitTest(nodes, 15, 15).id, "over");
  assert.equal(hitTest(nodes, 50, 50).id, "under");
});

test("the draw list colours a button by state, draws text with glyph quads, and reports missing fonts", () => {
  const root = { id: "root", kind: "panel", children: [
    { id: "ok", kind: "button", anchor: "tl", x: 0, y: 0, w: 60, h: 20, text: "AV", font: "test" },
    { id: "lost", kind: "label", anchor: "tl", x: 0, y: 30, text: "hi", font: "missing" },
  ] };
  const nodes = layoutUi(root, { w: 200, h: 200 }, measurer);
  const inter = new UiInteraction();
  inter.setLayout(nodes);
  const reports = [];
  const ctx = { fonts: new Map([["test", font]]), fontPageKey: (f, p) => `${f}:${p}`, report: (m) => reports.push(m) };

  const idle = buildDrawList(nodes, inter, ctx);
  const rect = idle.find((i) => i.kind === "rect" && i.w === 60);
  inter.pointerMove(5, 5);
  const hovered = buildDrawList(nodes, inter, ctx).find((i) => i.kind === "rect" && i.w === 60);
  inter.pointerDown(5, 5);
  const pressed = buildDrawList(nodes, inter, ctx).find((i) => i.kind === "rect" && i.w === 60);
  assert.notDeepEqual(hovered.color, rect.color, "hover changes the colour");
  assert.notDeepEqual(pressed.color, hovered.color, "pressing changes the colour again");

  const glyphs = idle.filter((i) => i.kind === "glyph");
  assert.equal(glyphs.length, 2, "A and V are drawn as two quads");
  assert.equal(glyphs[0].texture, "test:0");
  assert.ok(reports.some((m) => /font "missing" is not loaded/.test(m)), "a missing font is reported");
});
