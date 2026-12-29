// Runs a command while holding an exclusive lock, so concurrent test/verification runs cannot build
// into dist/ at the same time. tsc -b writes the same output files from several processes and the
// result is a torn dist/, which shows up as a test failure that is not in the code.
//
//   node scripts/with-lock.mjs npm test
//   node scripts/with-lock.mjs node --test test/foo.test.js
//
// The lock is a directory (mkdir is atomic on every platform we run on). A lock older than
// LOCK_STALE_MS is treated as abandoned and removed, so a crashed run cannot block the next one.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, openSync, writeSync, closeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// test-output/ is gitignored, unlike .build/, so the lock never shows up as a change.
const lockDir = join(root, "test-output", "verify-lock");
const LOCK_STALE_MS = 10 * 60 * 1000;
const WAIT_MS = 10 * 60 * 1000;

function stale() {
  try {
    return Date.now() - statSync(lockDir).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

function acquire() {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lockDir);
      const meta = join(lockDir, "owner.txt");
      const fd = openSync(meta, "w");
      writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), cmd: process.argv.slice(2) }));
      closeSync(fd);
      return;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      if (stale()) {
        console.error(`with-lock: removing stale lock at ${lockDir}`);
        rmSync(lockDir, { recursive: true, force: true });
        continue;
      }
      if (Date.now() > deadline) {
        const owner = existsSync(join(lockDir, "owner.txt")) ? readdirSync(lockDir) : [];
        throw new Error(`with-lock: timed out waiting for ${lockDir} (${owner.join(", ") || "no owner file"})`);
      }
      spawnSync(process.execPath, ["-e", "setTimeout(()=>{},250)"], { stdio: "ignore" });
    }
  }
}

function release() {
  try {
    rmSync(lockDir, { recursive: true, force: true });
  } catch {
    /* a lock we no longer own is someone else's problem; the stale check will clear it */
  }
}

const [, , ...argv] = process.argv;
if (argv.length === 0) {
  console.error("usage: node scripts/with-lock.mjs <command> [args...]");
  process.exit(2);
}

acquire();
// process.exit() ends the process without unwinding, so it must not be called inside the try: the
// lock would never be released and every later run would wait for the stale timeout instead.
let exitCode = 1;
try {
  const isNpm = /(^|[\\/])(npm|npm\.cmd|npm\.ps1)$/i.test(argv[0]);
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: root,
    stdio: "inherit",
    shell: isNpm || process.platform === "win32",
    env: process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    exitCode = 1;
  } else {
    exitCode = result.status ?? 1;
  }
} catch (err) {
  console.error(err && err.message ? err.message : err);
  exitCode = 1;
} finally {
  release();
}
process.exit(exitCode);
