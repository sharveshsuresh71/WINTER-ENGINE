// The editor's single point of contact with its desktop shell.
//
// Under Electron the shell exposes window.winter (desktop-electron/preload.cjs). Under the Tauri
// shell the same API arrives as window.__TAURI__. resolve() picks whichever is present, preferring
// the Electron bridge, so the Electron execution path never depends on Tauri names while the Tauri
// build keeps working untouched.
//
// Everything the editor reads or writes on disk goes through invoke() below. Nothing in this module
// (or in any UI file) opens a socket, reads a file directly or stores project data in localStorage.

function resolve() {
  if (window.winter) return { bridge: window.winter, tauri: false };
  if (window.__TAURI__) return { bridge: window.__TAURI__, tauri: true };
  throw new Error("no desktop bridge: the editor must run inside the WINTER ENGINE desktop shell");
}

/** Runs one backend command. Rejects with the backend's error message on failure. */
export function invoke(cmd, args = {}) {
  const { bridge } = resolve();
  return bridge.core.invoke(cmd, args);
}

/**
 * Native open dialog. Returns the chosen path, or null when cancelled.
 * The main process whitelists the options it forwards (backend/sanitize.cjs).
 */
export async function showOpenDialog(options) {
  const { bridge } = resolve();
  const result = await bridge.dialog.showOpenDialog(options);
  if (!result || result.canceled || !result.filePaths || result.filePaths.length === 0) return null;
  return result.filePaths[0];
}

/** Subscribes to native menu actions. Returns an unsubscribe function (no-op where unsupported). */
export function onMenuAction(callback) {
  const { bridge } = resolve();
  if (!bridge.menu || typeof bridge.menu.onAction !== "function") return () => {};
  bridge.menu.onAction(callback);
  return () => {};
}

/** Opens a local preview URL outside the editor. The shell refuses anything that is not local. */
export async function openExternal(url) {
  const { bridge } = resolve();
  if (!bridge.shell || typeof bridge.shell.openExternal !== "function") throw new Error("opening external links is not available");
  return bridge.shell.openExternal(url);
}

/**
 * The OS path of a file dropped on the window, or "" when the shell cannot tell.
 * Electron removed File.path; the shell exposes webUtils.getPathForFile instead. Older Tauri
 * webviews carried File.path, which is kept as a fallback for those.
 */
export function getPathForFile(file) {
  const { bridge } = resolve();
  if (bridge.files && typeof bridge.files.getPathForFile === "function") {
    const p = bridge.files.getPathForFile(file);
    if (p) return p;
  }
  return typeof file.path === "string" ? file.path : "";
}

/** True when running inside the Electron shell (window.winter). */
export function isElectron() {
  return !!window.winter;
}