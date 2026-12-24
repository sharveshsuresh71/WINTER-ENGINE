# WINTER ENGINE — Export Pipeline Audit

## Current Export Status
- **No export pipeline exists** in the current WINTER ENGINE build
- **No ZIP export** — must be implemented from scratch
- **No standalone build** — Tauri build target is NSIS installer, not tested in session
- **No web export** — Vite build produces static files, not packaged for distribution
- **No Android export** — not applicable without Android toolchain

## Required Export Targets (Phase 7)

### A. Portable Source Project ZIP
**Must include:**
- [ ] `package.json`
- [ ] `lockfile` (pnpm-lock.yaml or similar, when available)
- [ ] TypeScript source (`src/*.ts`, `vite.config.ts`)
- [ ] Scenes and levels (`levels/*.json`, `src/main.ts`)
- [ ] Assets (`assets/`, `vendor/`)

**Exclude:**
- [x] `node_modules/`
- [x] Temporary files
- [x] Build caches
- [x] Git history (by default)
- [x] Local credentials
- [x] API keys
- [x] Developer-specific absolute paths
- [x] Unnecessary generated files

**ZIP requirements:**
- [ ] Must be extractable on another Windows computer
- [ ] Provide exact setup and run instructions
- [ ] Include README with setup instructions
- [ ] Include `README.md` with: `npm install`, `npm run dev`, build commands

### B. Production Release ZIP
**Include:**
- [ ] Built game output (Tauri + Vite output)
- [ ] Runtime dependencies actually required
- [ ] Game assets (GLB, textures, etc.)
- [ ] Configuration files (tauri.conf.json, vite.config.ts)
- [ ] Required licenses (if any third-party assets used)
- [ ] Version information
- [ ] Launch instructions

**Exclude:**
- [ ] Development secrets
- [ ] node_modules (include only actual runtime deps)
- [ ] Editor caches
- [ ] Temporary files

**For Windows executable**:
- [ ] Use verified Windows packaging pipeline
- [ ] Include actual generated installer or application files
- [ ] Not assume Vite web build is standalone Windows executable

**For web export**:
- [ ] Include built web application
- [ ] Clear hosting/run guide (serve `dist/` with static server)

**For Android**:
- [ ] Only report successful export after verifying Android toolchain
- [ ] Generated package validation

## ZIP Quality and Verification

### Implement:
- [ ] ZIP integrity validation (check each entry)
- [ ] File count verification
- [ ] Uncompressed size calculation
- [ ] Compressed size calculation
- [ ] SHA-256 checksum generation
- [ ] Manifest file (MANIFEST.json or .txt)
- [ ] Missing dependency detection
- [ ] Missing asset detection
- [ ] Export error reporting (specific, helpful messages)
- [ ] Export progress indicator (for multi-file exports)
- [ ] Export cancellation support
- [ ] Destination selection (folder browser)
- [ ] Safe filename handling (no special chars, Unicode support)

### After Export — Show User:
- [ ] Exact destination folder path
- [ ] Open Folder action button
- [ ] ZIP verification action (re-check integrity)
- [ ] Copyable SHA-256 checksum to clipboard
- [ ] Generate `EXPORT_REPORT.md` with:
  - Export timestamp
  - Files included/counted
  - SHA-256 checksum
  - Dependencies noted
  - Known limitations
  - Launch instructions

### Automated Tests
- [ ] Extract ZIP into clean temporary folder
- [ ] Install dependencies (`npm install` or equivalent)
- [ ] Verify project can build (`npm run build` or `cargo build`)
- [ ] Launch the game and verify it runs
- [ ] Record actual results (hardware, scene, settings)
- [ ] Do not invent FPS figures — record actual hardware + scene + settings + results

### Path Safety
- [ ] Exported ZIP must NOT depend on original developer's absolute paths
- [ ] All asset references must be relative
- [ ] Configuration files must use relative paths
- [ ] README instructions must not reference developer machine paths

## Current Export Capabilities

### What Works (verified in this session)
- Tauri `cargo build --release` compiles the desktop app
- Vite `npm run build` compiles the frontend
- RYUKO project can be opened and played in the editor
- `summer.json` fallback for project opening works

### What Does NOT Work (needs implementation)
- [ ] `npm run build` → production frontend build (may have issues)
- [ ] ZIP export of any kind
- [ ] Windows standalone installer
- [ ] Web export package
- [ ] Console output with build logs
- [ ] Export progress tracking
- [ ] Export cancellation
- [ ] SHA-256 checksum generation
- [ ] EXPORT_REPORT.md generation
- [ ] Automated test: extract → install → build → launch

### Tauri Build Configuration
From `src-tauri/Cargo.toml`:
```toml
[build-dependencies]
tauri-build = { version = "2" }

[profile.release]
codegen-units = 1
lto = true
```

From `src-tauri/tauri.conf.json`:
```json
{
  "productName": "WINTER ENGINE",
  "version": "0.1.0",
  "identifier": "dev.winter.engine",
  "build": {
    "frontendDist": "../ui"
  },
  "bundle": {
    "active": true,
    "targets": ["nsis"]
  }
}
```

The NSIS target means Windows installer build, but actual testing of the build pipeline was not possible in this session (no Rust toolchain configured).

## Recommendations

1. **Implement ZIP export first** — This is the most critical deliverable
2. **Create two modes**: Portable source ZIP vs Production release ZIP
3. **Exclude absolute paths** rigorously — the extracted ZIP must work on another machine
4. **Generate EXPORT_REPORT.md** automatically after each export
5. **Add automated tests** that extract → install → build → launch
6. **Document setup instructions** for both developer machine and fresh machine
7. **Test the export pipeline** before marking complete
8. **Do not claim Windows executable export** until NSIS builder is actually tested
9. **For web export**: Vite build + static file serving guide
10. **For Android**: Note that Android toolchain verification is required