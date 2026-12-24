// Builds the engine TypeScript and copies its render modules into desktop/ui/engine, so the
// editor runs the same renderer code that the engine tests cover.
import { execSync } from "node:child_process";
import { cpSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
execSync("npm run build", { cwd: root, stdio: "inherit" });
const out = join(root, "desktop", "ui", "engine");
rmSync(out, { recursive: true, force: true });
// Only the modules the renderer imports: render/ and the vendored gl-matrix. CLI-only vendor code
// (zod) is left out on purpose.
for (const [dir, dest] of [["render", "render"], [join("vendor", "gl-matrix"), join("vendor", "gl-matrix")]]) {
  const src = join(root, "dist", dir);
  if (!existsSync(src)) throw new Error(`missing build output: ${src}`);
  cpSync(src, join(out, dest), { recursive: true });
}
console.log(`engine copied to ${out}`);
