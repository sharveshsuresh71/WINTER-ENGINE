// Loads bitmap fonts from URLs: the .fnt text and every page image it lists. A failed load rejects with a
// FontError that names the file, and the font is not registered, so no half-loaded font can be used.
import { parseBmFont, FontError } from "./font.js";
export class FontManager {
    constructor(fetchImpl = (u) => fetch(u)) {
        this.fetchImpl = fetchImpl;
        this.fonts = new Map();
        /** Every load failure, in order, so an editor or the player can show them. */
        this.errors = [];
    }
    async load(key, fntUrl) {
        const fail = (message) => {
            this.errors.push(message);
            throw new FontError(message);
        };
        let text;
        try {
            const res = await this.fetchImpl(fntUrl);
            if (!res.ok)
                fail(`font "${key}": cannot load ${fntUrl} (HTTP ${res.status})`);
            text = await res.text();
        }
        catch (err) {
            if (err instanceof FontError)
                throw err;
            return fail(`font "${key}": cannot load ${fntUrl} (${err.message})`);
        }
        let font;
        try {
            font = parseBmFont(text, fntUrl);
        }
        catch (err) {
            return fail(`font "${key}": ${err.message}`);
        }
        const pages = new Map();
        const base = fntUrl.slice(0, fntUrl.lastIndexOf("/") + 1);
        for (const page of font.pages) {
            const url = base + page.file;
            try {
                const res = await this.fetchImpl(url);
                if (!res.ok)
                    fail(`font "${key}": page ${page.file} is missing (HTTP ${res.status})`);
                const blob = await res.blob();
                pages.set(page.id, await createImageBitmap(blob));
            }
            catch (err) {
                if (err instanceof FontError)
                    throw err;
                return fail(`font "${key}": page ${page.file} could not be decoded (${err.message})`);
            }
        }
        const loaded = { key, font, pages };
        this.fonts.set(key, loaded);
        return loaded;
    }
    get(key) { return this.fonts.get(key); }
    keys() { return [...this.fonts.keys()]; }
}
