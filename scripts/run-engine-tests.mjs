// Runs the engine unit tests with node:test. Browser tests (*.browser.test.mjs) need a Chrome and run
// through `npm run test:render`. Live tests (*.live.test.mjs) call real AI services and are skipped here.
// The tests import compiled code from dist/, which is gitignored, so this always rebuilds it first.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const build = spawnSync("npm", ["run", "build:winter"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
if (build.status !== 0) process.exit(build.status ?? 1);

const testDir = join(root, "test");
const files = readdirSync(testDir)
  .filter(f => /\.test\.(js|mjs)$/.test(f))
  .filter(f => !/[-.]browser\.test\.(js|mjs)$/.test(f) && !/[-.]live\.test\.(js|mjs)$/.test(f))
  .map(f => join("test", f))
  .sort();

console.log(`Running ${files.length} engine unit test files`);
const run = spawnSync(process.execPath, ["--test", "--test-timeout=60000", "--test-force-exit", ...files], {
  cwd: root,
  stdio: "inherit",
  timeout: 300_000,
});
if (run.error) {
  console.error("Test runner error:", run.error.message);
  process.exit(1);
}
process.exit(run.status ?? 1);
