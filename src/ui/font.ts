// Bitmap font support in the standard BMFont text format (.fnt written by BMFont / msdf tools, with one
// or more page images). The page images are loaded by the caller, so the parser and layout run in Node.
//
// Loading fails loudly: a malformed file, a missing page, or a glyph that points at a page that does not
// exist is an error that names the file. A missing character (not an error) falls back to "?" and is
// counted, so a UI can show that text was substituted.

export interface Glyph {
  id: number;
  x: number; y: number; width: number; height: number;
  xoffset: number; yoffset: number; xadvance: number;
  page: number;
}

export interface BitmapFont {
  face: string;
  size: number;
  lineHeight: number;
  base: number;
  scaleW: number;
  scaleH: number;
  pages: { id: number; file: string }[];
  glyphs: Map<number, Glyph>;
  kerning: Map<string, number>;
}

export class FontError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FontError";
  }
}

const FALLBACK_CHAR = 63; // "?"

// Parses "key=value" pairs; values may be quoted strings. Returns the record name and its fields.
function parseRecord(line: string): { name: string; fields: Record<string, string> } {
  const space = line.indexOf(" ");
  const name = space < 0 ? line : line.slice(0, space);
  const rest = space < 0 ? "" : line.slice(space + 1);
  const fields: Record<string, string> = {};
  const re = /(\w+)=("([^"]*)"|\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    fields[m[1]] = m[3] !== undefined ? m[3] : m[2];
  }
  return { name, fields };
}

function intField(record: string, fields: Record<string, string>, key: string, { min = -Infinity }: { min?: number } = {}): number {
  const raw = fields[key];
  if (raw === undefined) throw new FontError(`${record} record is missing "${key}"`);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new FontError(`${record} "${key}" must be an integer >= ${min}, got "${raw}"`);
  return n;
}

export function parseBmFont(text: string, sourceName = "font.fnt"): BitmapFont {
  if (typeof text !== "string" || text.trim() === "") throw new FontError(`${sourceName} is empty`);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  let info: Record<string, string> | null = null;
  let common: Record<string, string> | null = null;
  const pages: { id: number; file: string }[] = [];
  const glyphs = new Map<number, Glyph>();
  const kerning = new Map<string, number>();
  let declaredPages = -1;
  let declaredChars = -1;
  let declaredKernings = -1;

  for (const line of lines) {
    const { name, fields } = parseRecord(line);
    if (name === "info") info = fields;
    else if (name === "common") common = fields;
    else if (name === "page") {
      const id = intField("page", fields, "id", { min: 0 });
      if (fields.file === undefined || fields.file === "") throw new FontError(`${sourceName}: page ${id} has no file name`);
      pages.push({ id, file: fields.file });
    } else if (name === "chars") declaredChars = intField("chars", fields, "count", { min: 0 });
    else if (name === "char") {
      const id = intField("char", fields, "id", { min: 0 });
      const glyph: Glyph = {
        id,
        x: intField("char", fields, "x", { min: 0 }),
        y: intField("char", fields, "y", { min: 0 }),
        width: intField("char", fields, "width", { min: 0 }),
        height: intField("char", fields, "height", { min: 0 }),
        xoffset: intField("char", fields, "xoffset"),
        yoffset: intField("char", fields, "yoffset"),
        xadvance: intField("char", fields, "xadvance", { min: 0 }),
        page: intField("char", fields, "page", { min: 0 }),
      };
      if (glyphs.has(id)) throw new FontError(`${sourceName}: character ${id} is defined twice`);
      glyphs.set(id, glyph);
    } else if (name === "kernings") declaredKernings = intField("kernings", fields, "count", { min: 0 });
    else if (name === "kerning") {
      const first = intField("kerning", fields, "first", { min: 0 });
      const second = intField("kerning", fields, "second", { min: 0 });
      kerning.set(`${first},${second}`, intField("kerning", fields, "amount"));
    }
  }

  if (!info) throw new FontError(`${sourceName} has no info record`);
  if (!common) throw new FontError(`${sourceName} has no common record`);
  const lineHeight = intField("common", common, "lineHeight", { min: 1 });
  const base = intField("common", common, "base", { min: 0 });
  const scaleW = intField("common", common, "scaleW", { min: 1 });
  const scaleH = intField("common", common, "scaleH", { min: 1 });
  declaredPages = intField("common", common, "pages", { min: 1 });
  if (pages.length !== declaredPages) {
    throw new FontError(`${sourceName} declares ${declaredPages} page(s) but lists ${pages.length}`);
  }
  if (declaredChars >= 0 && declaredChars !== glyphs.size) {
    throw new FontError(`${sourceName} declares ${declaredChars} character(s) but defines ${glyphs.size}`);
  }
  if (declaredKernings >= 0 && declaredKernings !== kerning.size) {
    throw new FontError(`${sourceName} declares ${declaredKernings} kerning pair(s) but defines ${kerning.size}`);
  }
  const pageIds = new Set(pages.map((p) => p.id));
  for (const g of glyphs.values()) {
    if (!pageIds.has(g.page)) throw new FontError(`${sourceName}: character ${g.id} uses page ${g.page}, which is not listed`);
    if (g.x + g.width > scaleW || g.y + g.height > scaleH) {
      throw new FontError(`${sourceName}: character ${g.id} lies outside the ${scaleW}x${scaleH} page`);
    }
  }
  if (!glyphs.has(FALLBACK_CHAR)) {
    throw new FontError(`${sourceName} has no "?" character, which is needed as the fallback for missing characters`);
  }
  return {
    face: info.face ?? "",
    size: intField("info", info, "size", { min: 1 }),
    lineHeight, base, scaleW, scaleH, pages, glyphs, kerning,
  };
}

/** Glyph for a code point, or the "?" glyph when the font lacks it. `substituted` says which happened. */
export function glyphFor(font: BitmapFont, codePoint: number): { glyph: Glyph; substituted: boolean } {
  const g = font.glyphs.get(codePoint);
  if (g) return { glyph: g, substituted: false };
  return { glyph: font.glyphs.get(FALLBACK_CHAR)!, substituted: true };
}

export interface PositionedGlyph {
  codePoint: number;
  x: number; y: number; width: number; height: number;
  page: number;
  u0: number; v0: number; u1: number; v1: number;
  line: number;
  substituted: boolean;
}

export interface TextLayout {
  glyphs: PositionedGlyph[];
  width: number;
  height: number;
  lines: number;
  substitutions: number;
}

/**
 * Lays out text with the font's advances, kerning, and newline handling. With maxWidth, words wrap at
 * spaces; a single word wider than maxWidth is broken between characters.
 */
export function layoutText(font: BitmapFont, text: string, { maxWidth = Infinity }: { maxWidth?: number } = {}): TextLayout {
  const out: PositionedGlyph[] = [];
  let line = 0;
  let cursor = 0;
  let width = 0;
  let subs = 0;
  const codes = Array.from(text);
  let prev = -1;
  const place = (cp: number) => {
    const { glyph, substituted } = glyphFor(font, cp);
    if (substituted) subs++;
    const k = prev >= 0 ? font.kerning.get(`${prev},${cp}`) ?? 0 : 0;
    cursor += k;
    out.push({
      codePoint: cp,
      x: cursor + glyph.xoffset,
      y: line * font.lineHeight + glyph.yoffset,
      width: glyph.width,
      height: glyph.height,
      page: glyph.page,
      u0: glyph.x / font.scaleW, v0: glyph.y / font.scaleH,
      u1: (glyph.x + glyph.width) / font.scaleW, v1: (glyph.y + glyph.height) / font.scaleH,
      line,
      substituted,
    });
    cursor += glyph.xadvance;
    width = Math.max(width, cursor);
    prev = cp;
  };
  const newline = () => { line++; cursor = 0; prev = -1; };

  // Tokens: words, single spaces, and newlines. Greedy wrapping starts a new line before a word that does
  // not fit; a word wider than the whole line is broken between characters. Spaces at the start of a
  // wrapped line are dropped.
  type Token = { kind: "word"; cps: number[] } | { kind: "space" } | { kind: "newline" };
  const tokens: Token[] = [];
  let word: number[] = [];
  const flush = () => { if (word.length) { tokens.push({ kind: "word", cps: word }); word = []; } };
  for (const ch of codes) {
    if (ch === "\n") { flush(); tokens.push({ kind: "newline" }); }
    else if (ch === " ") { flush(); tokens.push({ kind: "space" }); }
    else word.push(ch.codePointAt(0)!);
  }
  flush();

  const measure = (cps: number[]) => {
    let w = 0;
    let p = -1;
    for (const cp of cps) {
      const { glyph } = glyphFor(font, cp);
      if (p >= 0) w += font.kerning.get(`${p},${cp}`) ?? 0;
      w += glyph.xadvance;
      p = cp;
    }
    return w;
  };
  const spaceWidth = glyphFor(font, 32).glyph.xadvance;

  for (const tok of tokens) {
    if (tok.kind === "newline") { newline(); continue; }
    if (tok.kind === "space") {
      if (cursor > 0) { cursor += spaceWidth; prev = -1; }
      continue;
    }
    const w = measure(tok.cps);
    if (cursor > 0 && cursor + w > maxWidth) newline();
    for (const cp of tok.cps) {
      const { glyph } = glyphFor(font, cp);
      if (cursor > 0 && cursor + glyph.xadvance > maxWidth) newline();
      place(cp);
    }
  }
  return { glyphs: out, width, height: (line + 1) * font.lineHeight, lines: line + 1, substitutions: subs };
}
