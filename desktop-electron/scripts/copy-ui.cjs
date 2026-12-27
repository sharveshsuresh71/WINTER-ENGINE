// Copies the shared editor (desktop/ui, including the compiled engine) into ./ui so the packaged
// app carries everything it needs. Run before packaging: npm run dist.
"use strict";
const fs = require("fs");
const path = require("path");

const src = path.join(__dirname, "..", "..", "desktop", "ui");
const dest = path.join(__dirname, "..", "ui");
if (!fs.existsSync(path.join(src, "engine", "render"))) {
  console.error("desktop/ui/engine is missing. From the main folder run: npm run desktop:ui");
  process.exit(1);
}
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });
console.log(`editor copied to ${dest}`);
