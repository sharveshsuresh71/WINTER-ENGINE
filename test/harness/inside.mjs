// True when `target` is `base` or lies under it. Works with both "/" and "\" separators, so the same
// check passes on Windows, where path.join returns backslash paths and "base + '/'" never matches.
import { sep, resolve } from "node:path";

export function insideDir(base, target) {
  const b = resolve(base);
  const t = resolve(target);
  return t === b || t.startsWith(b.endsWith(sep) ? b : b + sep);
}
