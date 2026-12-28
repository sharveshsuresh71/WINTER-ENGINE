// Input shaping for the IPC boundary. The renderer is the editor's own UI, but the main process
// still validates what crosses the boundary: command names, argument objects and dialog options are
// checked here so a broken or hostile page cannot reach the backend with malformed input.
// Plain Node, no Electron imports, so it runs under `node --test`.
"use strict";

const MAX_CMD_LEN = 100;
const MAX_ARG_BYTES = 64 * 1024 * 1024; // one scene or asset payload; asset bytes travel as return values
const MAX_PATH_LEN = 4000;
const MAX_TITLE_LEN = 200;
const DIALOG_PROPERTIES = new Set(["openFile", "openDirectory", "multiSelections", "createDirectory"]);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Shapes the arguments of one invoke call. Returns the object to hand to the command handler.
 * Rejects non-string command names, non-object arguments and absurdly large payloads.
 */
function sanitizeInvokeArgs(cmd, args) {
  if (typeof cmd !== "string" || cmd.length === 0 || cmd.length > MAX_CMD_LEN) {
    throw new Error("invalid command name");
  }
  if (args === undefined || args === null) return {};
  if (!isPlainObject(args)) throw new Error(`${cmd} arguments must be an object`);
  let size = 0;
  for (const key of Object.keys(args)) {
    const value = args[key];
    if (value === null || value === undefined) continue;
    const t = typeof value;
    if (t === "string") size += value.length;
    else if (t === "number" || t === "boolean") size += 16;
    else if (t === "object") {
      // Arrays and plain objects (scene data, asset bytes as arrays) are measured, not accepted blind.
      try {
        size += JSON.stringify(value).length;
      } catch {
        throw new Error(`${cmd} contains a value that cannot be measured (cyclic?)`);
      }
      if (size > MAX_ARG_BYTES) throw new Error(`${cmd} arguments are too large`);
    } else {
      throw new Error(`${cmd} received an unsupported argument type: ${t}`);
    }
  }
  return args;
}

/**
 * Shapes dialog options before they reach dialog.showOpenDialog. Only the keys the editor uses are
 * kept; anything else is dropped. Properties are whitelisted; title and default path are bounded.
 */
function sanitizeDialogOptions(options) {
  if (options === undefined || options === null) return {};
  if (!isPlainObject(options)) throw new Error("dialog options must be an object");
  const out = {};
  if (typeof options.title === "string") out.title = options.title.slice(0, MAX_TITLE_LEN);
  if (typeof options.defaultPath === "string") out.defaultPath = options.defaultPath.slice(0, MAX_PATH_LEN);
  if (typeof options.message === "string") out.message = options.message.slice(0, MAX_TITLE_LEN);
  if (typeof options.buttonLabel === "string") out.buttonLabel = options.buttonLabel.slice(0, MAX_TITLE_LEN);
  if (Array.isArray(options.properties)) {
    const props = options.properties.filter((p) => typeof p === "string" && DIALOG_PROPERTIES.has(p));
    if (props.length) out.properties = props;
  }
  if (Array.isArray(options.filters)) {
    out.filters = options.filters
      .filter((f) => isPlainObject(f) && typeof f.name === "string" && Array.isArray(f.extensions))
      .map((f) => ({ name: f.name.slice(0, MAX_TITLE_LEN), extensions: f.extensions.filter((e) => typeof e === "string" && e.length <= 16).slice(0, 32) }));
  }
  return out;
}

/**
 * A required path-like argument: a non-empty string of bounded length. Used by the command handlers
 * so a wrong-typed argument fails with a clear message instead of a filesystem TypeError.
 */
function requirePath(value, name) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${name} must be a path`);
  if (value.length > MAX_PATH_LEN) throw new Error(`${name} is too long`);
  if (value.includes("\0")) throw new Error(`${name} contains a NUL character`);
  return value;
}

module.exports = { sanitizeInvokeArgs, sanitizeDialogOptions, requirePath, MAX_PATH_LEN };