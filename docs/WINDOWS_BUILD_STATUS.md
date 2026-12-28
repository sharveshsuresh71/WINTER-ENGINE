# Windows desktop build status

> **Historical (Tauri-era).** The editor of record is now Electron (`desktop-electron/` with `desktop/ui/`); the
> Tauri shell under `desktop/` is no longer the primary target. The installer/clean-machine rows below were never
> verified on Windows. For current status see [FINAL_COMPLETION_REPORT.md](../FINAL_COMPLETION_REPORT.md).

Built here on Linux with cross-compilation (x86_64-pc-windows-gnu), not on Windows.

| Step | Result | Evidence |
|---|---|---|
| Linux desktop shell compiles (cargo check) | PASS | 13 warnings (Rust 2024 static-mut lints), 0 errors |
| Rust tests (Linux) | PASS | 35 passed, 0 failed |
| Desktop UI build (scripts/build-desktop-ui.mjs) | PASS | desktop/ui ready |
| Windows target check (cargo check --target x86_64-pc-windows-gnu) | PASS | Finished |
| Windows executable (cargo build --target x86_64-pc-windows-gnu) | PASS | winter-engine-desktop.exe, PE32+ x86-64, 64 MB, debug profile, no debug info |
| NSIS installer (tauri build --debug --bundles nsis) | PASS | WINTER ENGINE_0.1.0_x64-setup.exe, 15.1 MB, Nullsoft installer (PE32 GUI) |
| Installer installs and launches on Windows | BLOCKED | No Windows machine in this environment |
| Release-profile build (LTO) | NOT RUN | Built the debug profile; release build not attempted |

Notes:
- The first Windows link failed twice because the sandbox disk was full (ENOSPC). That was an environment problem, not a code problem.
- Build used: rustc/cargo 1.100.1 (conda-forge), Windows std 1.100.1, MinGW-w64 11.0.1, NSIS (Ubuntu), @tauri-apps/cli 2.x.
- Setting CARGO_PROFILE_DEV_DEBUG=0 reduced output size; it does not change behaviour.

## Release profile (built later in the same session)

| Step | Result | Evidence |
|---|---|---|
| Release executable (cargo build --release, lto=true, codegen-units=1) | PASS | winter-engine-desktop.exe, 14.5 MB, PE32+ x86-64 |
| Release NSIS installer (tauri build --bundles nsis) | PASS | WINTER ENGINE_0.1.0_x64-setup.exe, 7.9 MiB |
| Installer runs and the app launches on Windows | BLOCKED | No Windows machine in this environment |
