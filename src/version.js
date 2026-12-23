// Single source of truth for the engine version: package.json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
export const VERSION = JSON.parse(readFileSync(pkgPath, "utf8")).version;
