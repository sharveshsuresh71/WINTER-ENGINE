// Writes the UI font fixtures: a valid BMFont with a white 64x64 page, and two broken fonts used by the
// font-failure tests. Run: node test/fixtures/make-ui-font.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "ui-font");

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

// An opaque white RGBA PNG of the given size.
function whitePng(w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h, 255);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0; // filter type 0 per row
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CHARS = `char id=63 x=0 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=65 x=10 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=86 x=20 y=0 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=32 x=0 y=12 width=0 height=0 xoffset=0 yoffset=0 xadvance=4 page=0 chnl=15
char id=66 x=10 y=12 width=10 height=12 xoffset=0 yoffset=1 xadvance=10 page=0 chnl=15
char id=10 x=20 y=12 width=0 height=0 xoffset=0 yoffset=0 xadvance=0 page=0 chnl=15`;

const valid = (page) => `info face="Test" size=12 bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1
common lineHeight=14 base=11 scaleW=64 scaleH=64 pages=1 packed=0
page id=0 file="${page}"
chars count=6
${CHARS}
kernings count=1
kerning first=65 second=86 amount=-2
`;

writeFileSync(join(dir, "test.fnt"), valid("test_0.png"));
writeFileSync(join(dir, "test_0.png"), whitePng(64, 64));
// The page file is not present, so loading this font fails at the page.
writeFileSync(join(dir, "badpage.fnt"), valid("nope.png"));
// Declares two pages but lists one: the parser refuses it before any page is fetched.
writeFileSync(join(dir, "broken.fnt"), valid("test_0.png").replace("pages=1", "pages=2"));
console.log("wrote", join(dir, "test.fnt"), join(dir, "test_0.png"), join(dir, "badpage.fnt"), join(dir, "broken.fnt"));
