// Loads bitmap fonts from URLs: the .fnt text and every page image it lists. A failed load rejects with a
// FontError that names the file, and the font is not registered, so no half-loaded font can be used.
import { parseBmFont, BitmapFont, FontError } from "./font.js";

export interface LoadedFont {
  key: string;
  font: BitmapFont;
  /** Decoded page images by page id. The renderer uploads these as textures. */
  pages: Map<number, ImageBitmap>;
}

export type FetchLike = (url: string) => Promise<Response>;

export class FontManager {
  private fonts = new Map<string, LoadedFont>();
  /** Every load failure, in order, so an editor or the player can show them. */
  readonly errors: string[] = [];

  constructor(private readonly fetchImpl: FetchLike = (u) => fetch(u)) {}

  async load(key: string, fntUrl: string): Promise<LoadedFont> {
    const fail = (message: string): never => {
      this.errors.push(message);
      throw new FontError(message);
    };
    let text: string;
    try {
      const res = await this.fetchImpl(fntUrl);
      if (!res.ok) fail(`font "${key}": cannot load ${fntUrl} (HTTP ${res.status})`);
      text = await res.text();
    } catch (err) {
      if (err instanceof FontError) throw err;
      return fail(`font "${key}": cannot load ${fntUrl} (${(err as Error).message})`);
    }

    let font: BitmapFont;
    try {
      font = parseBmFont(text, fntUrl);
    } catch (err) {
      return fail(`font "${key}": ${(err as Error).message}`);
    }

    const pages = new Map<number, ImageBitmap>();
    const base = fntUrl.slice(0, fntUrl.lastIndexOf("/") + 1);
    for (const page of font.pages) {
      const url = base + page.file;
      try {
        const res = await this.fetchImpl(url);
        if (!res.ok) fail(`font "${key}": page ${page.file} is missing (HTTP ${res.status})`);
        const blob = await res.blob();
        pages.set(page.id, await createImageBitmap(blob));
      } catch (err) {
        if (err instanceof FontError) throw err;
        return fail(`font "${key}": page ${page.file} could not be decoded (${(err as Error).message})`);
      }
    }
    const loaded: LoadedFont = { key, font, pages };
    this.fonts.set(key, loaded);
    return loaded;
  }

  get(key: string): LoadedFont | undefined { return this.fonts.get(key); }
  keys(): string[] { return [...this.fonts.keys()]; }
}
