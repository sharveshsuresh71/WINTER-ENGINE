// Application settings and the recent-projects list. Both are small JSON files in the app's data
// folder. A corrupt file is replaced by defaults and reported, never allowed to stop the app.
"use strict";
const fs = require("fs");
const path = require("path");

const DEFAULT_SETTINGS = { theme: "dark", recentLimit: 10, lastDirectory: "" };
const THEMES = ["dark", "light"];

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function readJson(file, fallback, onError) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (onError) onError(`${path.basename(file)} is damaged and was reset: ${e.message}`);
    return fallback;
  }
}

function sanitizeSettings(input) {
  const out = { ...DEFAULT_SETTINGS };
  if (input && typeof input === "object") {
    if (THEMES.includes(input.theme)) out.theme = input.theme;
    if (Number.isInteger(input.recentLimit) && input.recentLimit >= 1 && input.recentLimit <= 20) out.recentLimit = input.recentLimit;
    if (typeof input.lastDirectory === "string" && input.lastDirectory.length <= 1000) out.lastDirectory = input.lastDirectory;
  }
  return out;
}

function createAppState({ dir, onError }) {
  const settingsFile = path.join(dir, "settings.json");
  const recentFile = path.join(dir, "recent.json");

  let settings = sanitizeSettings(readJson(settingsFile, DEFAULT_SETTINGS, onError));
  let recent = readJson(recentFile, [], onError);
  if (!Array.isArray(recent)) recent = [];

  const saveRecent = () => writeAtomic(recentFile, JSON.stringify(recent, null, 2));

  function isProjectFolder(p) {
    try {
      return fs.statSync(p).isDirectory() && (fs.existsSync(path.join(p, "winter.project.json")) || fs.existsSync(path.join(p, "summer.json")));
    } catch {
      return false;
    }
  }

  return {
    settings() {
      return { ...settings };
    },
    setSettings(patch) {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("settings must be an object");
      const unknown = Object.keys(patch).filter((k) => !(k in DEFAULT_SETTINGS));
      if (unknown.length) throw new Error(`unknown setting: ${unknown.join(", ")}`);
      settings = sanitizeSettings({ ...settings, ...patch });
      writeAtomic(settingsFile, JSON.stringify(settings, null, 2));
      return { ...settings };
    },
    // Projects that no longer exist on disk are dropped from the list.
    recentProjects() {
      const alive = recent.filter((r) => isProjectFolder(r.path));
      if (alive.length !== recent.length) {
        recent = alive;
        saveRecent();
      }
      return recent.slice(0, settings.recentLimit);
    },
    addRecent(projectPath, name) {
      if (typeof projectPath !== "string" || projectPath.length === 0 || projectPath.length > 1000) throw new Error("path must be text");
      const abs = path.resolve(projectPath);
      recent = [{ path: abs, name: String(name || path.basename(abs)).slice(0, 120), openedAt: new Date().toISOString() }, ...recent.filter((r) => path.resolve(r.path) !== abs)];
      recent = recent.slice(0, settings.recentLimit);
      saveRecent();
      return recent.slice();
    },
    removeRecent(projectPath) {
      const abs = path.resolve(String(projectPath));
      recent = recent.filter((r) => path.resolve(r.path) !== abs);
      saveRecent();
      return recent.slice();
    },
  };
}

module.exports = { createAppState, sanitizeSettings, DEFAULT_SETTINGS };
