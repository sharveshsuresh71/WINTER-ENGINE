// Local preview server for Three.js ("summer") projects. It serves the project folder over
// 127.0.0.1 so the editor can open it in a browser. It does not run Vite or bundle code: a project
// must already be in a form the browser can load (plain ES modules or a built bundle).
"use strict";
const fs = require("fs");
const http = require("http");
const path = require("path");
const { resolveInProject, safeRelative, PROJECT_FILE } = require("./project.cjs");

const SUMMER_FILE = "summer.json";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".ozz": "application/octet-stream",
  ".ktx2": "image/ktx2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
};

let current = null; // { server, root, url }

function isSummerProject(root) {
  return fs.existsSync(path.join(root, SUMMER_FILE)) && !fs.existsSync(path.join(root, PROJECT_FILE));
}

// Turns a URL path into a project-relative path. Anything hidden, traversing, or empty is refused.
function requestToRel(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, "") || "index.html";
  const parts = rel.split("/");
  if (parts.some((p) => p.startsWith(".") || p === "")) return null;
  try {
    return safeRelative(rel);
  } catch {
    return null;
  }
}

function serve(root, req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end();
    return;
  }
  const rel = requestToRel(new URL(req.url, "http://127.0.0.1").pathname);
  if (!rel) {
    res.writeHead(404).end("not found");
    return;
  }
  let file;
  try {
    file = resolveInProject(root, rel);
    if (!fs.lstatSync(file).isFile()) throw new Error("not a file");
  } catch {
    res.writeHead(404).end("not found");
    return;
  }
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
}

// Starts (or restarts) the preview for a summer project. Returns the local URL.
async function startPreview(root) {
  if (!isSummerProject(root)) {
    throw new Error("this folder is not a Three.js project (summer.json is missing)");
  }
  stopPreview();
  const server = http.createServer((req, res) => serve(root, req, res));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      current = { server, root, url };
      resolve(url);
    });
  });
}

function stopPreview() {
  if (current) {
    current.server.close();
    current = null;
  }
}

function previewUrl() {
  return current ? current.url : null;
}

module.exports = { startPreview, stopPreview, previewUrl, isSummerProject, requestToRel, MIME, SUMMER_FILE };
