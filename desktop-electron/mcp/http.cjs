#!/usr/bin/env node
// WINTER ENGINE MCP server over HTTP (MCP Streamable HTTP, JSON responses). Use this for agents that
// connect by URL: ChatGPT (developer mode connectors), OpenCode, Kilo Code, and any other remote-MCP client.
//
// Required environment:
//   WINTER_MCP_TOKEN   bearer token every request must send (the server will not start without it)
// Optional:
//   WINTER_MCP_PORT    default 8765
//   WINTER_MCP_HOST    default 127.0.0.1 (use a tunnel to make it reachable; see README)
//   WINTER_MCP_ROOTS   folders agents may touch
"use strict";
const http = require("http");
const crypto = require("crypto");
const { dispatch } = require("./server.cjs");

// Until the shared approval/rollback layer is complete, remote ChatGPT sessions
// receive inspection-only tools. Local desktop clients retain their existing tool set.
const READ_ONLY_TOOLS = new Set([
  "winter_open_project",
  "winter_load_scene",
  "winter_validate_scene",
  "winter_missing_assets",
  "winter_list_assets",
  "winter_list_editor_docs",
  "winter_load_editor_doc",
]);

function dispatchHttp(msg) {
  if (msg?.method === "tools/list") {
    const response = dispatch(msg);
    if (response?.result?.tools) response.result.tools = response.result.tools.filter((tool) => READ_ONLY_TOOLS.has(tool.name));
    return response;
  }
  if (msg?.method === "tools/call" && !READ_ONLY_TOOLS.has(msg?.params?.name)) {
    return {
      jsonrpc: "2.0",
      id: msg.id ?? null,
      result: { content: [{ type: "text", text: `Tool ${msg?.params?.name || "unknown"} is disabled on remote ChatGPT connections until approval and rollback are implemented.` }], isError: true },
    };
  }
  return dispatch(msg);
}

const MAX_BODY = 1024 * 1024;

function tokenOk(header, token) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(token);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

function createHttpServer({ token }) {
  if (!token || token.length < 16) throw new Error("WINTER_MCP_TOKEN must be set to at least 16 characters");
  return http.createServer(async (req, res) => {
    if (req.url !== "/mcp" && req.url !== "/mcp/") return sendJson(res, 404, { error: "not found" });
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return sendJson(res, 405, { error: "use POST" });
    }
    if (!tokenOk(req.headers.authorization, token)) {
      res.setHeader("www-authenticate", 'Bearer realm="winter-engine"');
      return sendJson(res, 401, { error: "missing or wrong bearer token" });
    }
    let parsed;
    try {
      parsed = JSON.parse(await readBody(req));
    } catch (e) {
      return sendJson(res, e.status || 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: e.message || "parse error" } });
    }
    const batch = Array.isArray(parsed);
    const replies = (batch ? parsed : [parsed]).map((m) => {
      try {
        return dispatchHttp(m);
      } catch (e) {
        return { jsonrpc: "2.0", id: m && m.id !== undefined ? m.id : null, error: { code: -32603, message: e.message } };
      }
    }).filter((r) => r !== null);
    if (replies.length === 0) return sendJson(res, 202);
    return sendJson(res, 200, batch ? replies : replies[0]);
  });
}

function main() {
  const token = process.env.WINTER_MCP_TOKEN || "";
  if (token.length < 16) {
    process.stderr.write("Set WINTER_MCP_TOKEN to a random secret of at least 16 characters before starting.\n");
    process.exit(1);
  }
  const port = Number(process.env.WINTER_MCP_PORT || 8765);
  const host = process.env.WINTER_MCP_HOST || "127.0.0.1";
  createHttpServer({ token }).listen(port, host, () => {
    process.stderr.write(`WINTER MCP server listening on http://${host}:${port}/mcp\n`);
  });
}

if (require.main === module) main();

module.exports = { createHttpServer, tokenOk, dispatchHttp, READ_ONLY_TOOLS };
