# WINTER ENGINE Pair 4 — Runtime scripting and Windows acceptance

## Delivered

### Runtime scripting
- Added `src/game/runtime/script-runtime.ts` and exported it from `src/game/runtime/index.ts`.
- Trusted project-authored JavaScript lifecycle: `onStart`, `onUpdate`, `onEvent`, `onStop`.
- Capability API supplied by the host: entity transforms, input, logging, project events, and optional script state/entity lookup.
- Stable registration order, delta-time clamping, enable/disable, replace/remove, and bounded fault diagnostics.
- One failing script is disabled without taking down other scripts.
- Added Vitest coverage for lifecycle order, time-step validation, fault isolation, and registration controls.

**Security boundary:** JavaScript `Function` is used to compile project scripts. These scripts are trusted developer-authored code, not sandboxed. Do not run scripts from untrusted projects or downloaded content. A hardened untrusted-script runtime would require a worker/iframe or separate process with an explicit message protocol.

### Windows export acceptance
- Added `scripts/verify-windows-export.mjs` to verify the export manifest, every listed file's size and SHA-256, and the HTML entry point.
- Added `scripts/test-windows-export.ps1` for PowerShell structural checks and optional executable launch smoke test.
- The verifier writes `WINDOWS_ACCEPTANCE_REPORT.json` into the export directory.
- Static web exports do not contain an `.exe`; use `-GameExecutable` only for a packaged desktop build.

## Run

From the WINTER ENGINE repository root:

```powershell
# Run focused runtime tests (requires the repository dependencies)
npx vitest run src/game/runtime/script-runtime.test.ts

# Verify a static game export
node scripts/verify-windows-export.mjs .\build\MyGame

# Verify a packaged Windows game and launch it for a basic startup smoke test
.\scripts\test-windows-export.ps1 -ExportDirectory .\build\MyGame -GameExecutable "MyGame.exe" -LaunchGame
```

## Acceptance limits

The structural verifier checks the exported artifact, not the actual rendering/audio/input correctness. A real Windows acceptance run must be performed on the target machine with the actual GPU and gamepad/audio devices. The optional launch smoke test only proves the process stays alive for five seconds; it does not prove gameplay. No physical Windows GPU or device test is claimed by this patch.
