// electron-builder afterPack hook.
//
// The Windows build sets `win.signAndEditExecutable: false` because electron-builder's built-in
// executable editing extracts the winCodeSign archive, which contains macOS symlinks. Creating
// symlinks on Windows needs a privilege that normal (non-admin) accounts do not have, so the
// built-in step fails with "Cannot create symbolic link : A required privilege is not held by the
// client" on such machines. This hook applies the same icon and version resources with rcedit.
//
// rcedit ships inside the winCodeSign archive. electron-builder extracts everything except the two
// macOS symlinks before reporting the failure, so rcedit-x64.exe is on disk in the cache. If it is
// not found the hook only warns: the app still runs, just with Electron's default icon/metadata.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

function findRcedit() {
  const candidates = [];
  if (process.env.WINTER_RCEDIT) candidates.push(process.env.WINTER_RCEDIT);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const cacheRoot = path.join(local, "electron-builder", "Cache", "winCodeSign");
  try {
    for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) candidates.push(path.join(cacheRoot, entry.name, "rcedit-x64.exe"));
    }
  } catch {
    // No cache yet: the caller falls back to a warning.
  }
  candidates.push(path.join(__dirname, "..", "node_modules", "rcedit", "bin", "rcedit-x64.exe"));
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const appInfo = context.packager.appInfo;
  const exe = path.join(context.appOutDir, `${appInfo.productFilename}.exe`);
  if (!fs.existsSync(exe)) {
    console.warn(`afterPack: ${exe} not found, skipping icon/version resources`);
  } else {
    const rcedit = findRcedit();
    if (!rcedit) {
      console.warn("afterPack: rcedit not found, the executable keeps Electron's default icon and metadata");
    } else {
      const icon = path.join(__dirname, "..", "icon.ico");
      const version = appInfo.version || "0.1.0";
      const args = [
        exe,
        "--set-icon", icon,
        "--set-version-string", "FileDescription", appInfo.description || appInfo.productName,
        "--set-version-string", "ProductName", appInfo.productName,
        "--set-version-string", "CompanyName", (appInfo.companyName) || "WINTER ENGINE",
        "--set-version-string", "OriginalFilename", `${appInfo.productFilename}.exe`,
        "--set-version-string", "InternalName", appInfo.productFilename,
        "--set-file-version", version,
        "--set-product-version", version,
      ];
      const result = spawnSync(rcedit, args, { encoding: "utf8", windowsHide: true });
      if (result.status !== 0) {
        throw new Error(`afterPack: rcedit failed (${result.status}): ${(result.stderr || result.stdout || "").trim()}`);
      }
      console.log(`afterPack: applied icon and version ${version} to ${path.basename(exe)}`);
    }
  }

  // Copy AI generation worker and its dependencies
  // IMPORTANT: Copy to resources/ so process.resourcesPath in main.cjs can find it
  // This runs regardless of rcedit availability
  const projectRoot = path.join(__dirname, "..", "..");
  const aiGenSrc = path.join(projectRoot, "services", "ai-generation");
  const aiGenDest = path.join(context.appOutDir, "resources", "services", "ai-generation");
  
  if (fs.existsSync(aiGenSrc)) {
    console.log(`afterPack: copying AI generation worker from ${aiGenSrc} to ${aiGenDest}`);
    copyDirSync(aiGenSrc, aiGenDest);
    console.log(`afterPack: AI generation worker copied successfully`);
  } else {
    console.warn(`afterPack: AI generation worker source not found at ${aiGenSrc}`);
  }

  // Copy requirements.txt if it exists
  const reqSrc = path.join(projectRoot, "services", "ai-generation", "requirements.txt");
  const reqDest = path.join(aiGenDest, "requirements.txt");
  if (fs.existsSync(reqSrc)) {
    fs.copyFileSync(reqSrc, reqDest);
    console.log(`afterPack: requirements.txt copied`);
  }
};
