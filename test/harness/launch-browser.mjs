// One place that finds a Chrome executable and launches it for the browser tests.
// Order: CHROME_PATH, then PUPPETEER_EXECUTABLE_PATH, then a standard Chrome install on Windows,
// then the bundled @sparticuz/chromium binary on Linux. Chrome is the only browser accepted;
// Edge is not used because it has not been verified for these tests.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { platform } from "node:os";

function windowsChromeCandidates() {
  return [
    join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  ];
}

export async function resolveChromeExecutable() {
  for (const name of ["CHROME_PATH", "PUPPETEER_EXECUTABLE_PATH"]) {
    const p = process.env[name];
    if (p) {
      if (!existsSync(p)) throw new Error(`${name} is set to "${p}", which does not exist`);
      return p;
    }
  }
  if (platform() === "win32") {
    const found = windowsChromeCandidates().find(p => existsSync(p));
    if (found) return found;
    throw new Error("Google Chrome was not found in its standard install location. Install Chrome or set CHROME_PATH to chrome.exe.");
  }
  if (platform() === "linux") {
    const chromium = (await import("@sparticuz/chromium")).default;
    return chromium.executablePath();
  }
  throw new Error(`No Chrome launcher for ${platform()}. Set CHROME_PATH to a Chrome executable.`);
}

export async function launchChrome(puppeteer) {
  const lib = puppeteer ?? (await import("puppeteer-core")).default;
  const executablePath = await resolveChromeExecutable();
  const usingBundled = platform() === "linux" && !process.env.CHROME_PATH && !process.env.PUPPETEER_EXECUTABLE_PATH;
  const bundledArgs = usingBundled ? (await import("@sparticuz/chromium")).default.args : [];
  // Chrome refuses to start as root without --no-sandbox. CI runners and normal users are not root.
  const root = typeof process.getuid === "function" && process.getuid() === 0;
  // Each launch gets its own user data dir so concurrent instances (--test-concurrency) do not
  // collide on the default profile, locks, or remote-debugging port.
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const userDataDir = mkdtempSync(join(tmpdir(), "winter-chrome-"));
  const args = [
    ...bundledArgs,
    ...(root ? ["--no-sandbox"] : []),
    // CI stability: run each browser with its own profile and without the zygote (zygote sharing
    // can cause flaky crashes under concurrency). Disable the GPU sandbox because SwiftShader is
    // used in headless CI where a real GPU sandbox is not available.
    "--disable-gpu-sandbox",
    "--no-zygote",
    `--user-data-dir=${userDataDir}`,
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-dev-shm-usage",
    // Keep timers and animation running even when the headless window is not focused, so
    // requestAnimationFrame-driven games and the editor render loop do not stall.
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ];
  try {
    return await lib.launch({ executablePath, headless: true, args, timeout: 120000, protocolTimeout: 600000 });
  } catch (err) {
    throw new Error(`Chrome failed to start from ${executablePath}: ${err.message}`);
  }
}
