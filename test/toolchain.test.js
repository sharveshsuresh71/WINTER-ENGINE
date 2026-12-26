// Regression check: tsconfig files that set ignoreDeprecations must match the installed TypeScript
// major version. TypeScript 5.x rejects "6.0" with TS5103, which is what broke the Windows build
// when an older TypeScript was installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = rel => readFileSync(new URL(rel, import.meta.url), "utf8");
const parseJsonc = text => JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));

test("ignoreDeprecations matches the installed TypeScript major version", () => {
  const ts = JSON.parse(read("../node_modules/typescript/package.json")).version;
  const major = Number(ts.split(".")[0]);
  for (const rel of ["../scripts/winter.tsconfig.build.json", "../scripts/engine.tsconfig.build.json", "../tsconfig.json"]) {
    const cfg = parseJsonc(read(rel));
    const value = cfg.compilerOptions?.ignoreDeprecations;
    if (!value) continue;
    const wanted = Number(String(value).split(".")[0]);
    assert.equal(major, wanted, `${rel} sets ignoreDeprecations "${value}", but TypeScript ${ts} is installed. Run npm ci to install the locked version.`);
  }
});

test("the root TypeScript pin matches the lockfile", () => {
  const pkg = JSON.parse(read("../package.json"));
  const lock = JSON.parse(read("../package-lock.json"));
  assert.equal(lock.packages[""].devDependencies.typescript, pkg.devDependencies.typescript);
});
