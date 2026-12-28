// Resolves winter://ui/... requests to files under the editor folder. The editor is served from a
// privileged custom scheme instead of file://, because Chromium blocks ES module imports and fetch()
// from file:// origins: without this the packaged editor cannot load its own modules or the Jolt and
// Ozz WASM files. Path mapping is pure and tested (test/electron-static-server.test.js); main.cjs
// streams the resolved file and adds the response headers.
//
// Works inside app.asar: Electron patches fs for asar archives, and this module only uses fs.stat.
"use strict";
const fs = require("fs");
const path = require("path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".ozz": "application/octet-stream",
  ".ktx2": "image/ktx2",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

const HOST = "ui"; // winter://ui/... is the editor; any other host is refused.

/**
 * Builds a resolver for one editor folder.
 * resolve(url) returns { file, type } for a file that exists and is safe to serve, or null for
 * anything else (wrong host, traversal, absolute path, missing file, directory, hidden file).
 */
function createUiResolver({ rootDir }) {
  const root = path.resolve(rootDir);
  return function resolve(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== "winter:") return null;
    if (parsed.host !== HOST) return null;
    let decoded;
    try {
      decoded = decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
    // Normalise: one or more leading slashes, then reject any non-normal component.
    const rel = decoded.replace(/^\/+/, "") || "index.html";
    const parts = rel.split(/[\\/]/);
    if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
    if (/^[a-zA-Z]:/.test(rel) || rel.startsWith("/")) return null;
    let file;
    try {
      file = path.join(root, ...parts);
    } catch {
      return null;
    }
    // Belt and braces: the resolved path must stay inside the editor folder.
    const resolvedRoot = path.resolve(root) + path.sep;
    if (!(path.resolve(file) + path.sep).startsWith(resolvedRoot) && path.resolve(file) !== path.resolve(root)) return null;
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return null;
    }
    if (!st.isFile()) return null;
    // Dot-files (source maps of vendored bundles included) are not served; the editor does not need them.
    if (parts.some((p) => p.startsWith("."))) return null;
    return { file, type: MIME[path.extname(file).toLowerCase()] || "application/octet-stream", size: st.size };
  };
}

module.exports = { createUiResolver, MIME, HOST };