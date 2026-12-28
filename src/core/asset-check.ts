// Checks asset references against the files on disk: missing files, and files whose contents do not match
// their extension (corrupted or renamed). Reads go through a callback, so the check runs in Node and in tests.
export interface AssetRef { path: string; kind?: string }
export interface AssetReport { ok: string[]; missing: string[]; corrupt: { path: string; reason: string }[] }

const SIGNATURES: Record<string, { bytes: number[]; label: string }> = {
  png: { bytes: [0x89, 0x50, 0x4e, 0x47], label: "PNG" },
  jpg: { bytes: [0xff, 0xd8, 0xff], label: "JPEG" },
  jpeg: { bytes: [0xff, 0xd8, 0xff], label: "JPEG" },
  glb: { bytes: [0x67, 0x6c, 0x54, 0x46], label: "glTF binary" },
  ogg: { bytes: [0x4f, 0x67, 0x67, 0x53], label: "Ogg" },
  wav: { bytes: [0x52, 0x49, 0x46, 0x46], label: "WAV (RIFF)" },
};

/** Checks the first bytes of a file against its extension. Unknown extensions are not checked. */
export function signatureProblem(path: string, data: Uint8Array): string | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const sig = SIGNATURES[ext];
  if (!sig) return null;
  if (data.length < sig.bytes.length) return `file is too short to be a ${sig.label}`;
  const match = sig.bytes.every((b, i) => data[i] === b);
  return match ? null : `file contents are not a ${sig.label}`;
}

export function checkAssets(refs: AssetRef[], read: (path: string) => Uint8Array | null): AssetReport {
  const report: AssetReport = { ok: [], missing: [], corrupt: [] };
  const seen = new Set<string>();
  for (const ref of refs) {
    if (seen.has(ref.path)) continue;   // the same file referenced twice is checked once
    seen.add(ref.path);
    const data = read(ref.path);
    if (!data) { report.missing.push(ref.path); continue; }
    const problem = signatureProblem(ref.path, data);
    if (problem) report.corrupt.push({ path: ref.path, reason: problem });
    else report.ok.push(ref.path);
  }
  return report;
}
