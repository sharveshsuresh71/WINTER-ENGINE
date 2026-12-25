# P2 and P3: Ozz skinning and a 3D enemy in desktop Play mode

Base commit: `7070fee1a6b3e55ebb9e2394877e5bbf0a96560e` (HEAD of main when this patch was made)

Apply with `./scripts/apply-p2-p3.sh` from the repo root. It refuses to run unless HEAD is the base
commit, checks the patch first, and applies it with `git apply`.

## P2: Ozz character in Play mode
- `src/game/ozz/play-animation.ts` (new): `PlayAnimation` builds one skinned character from Ozz skeleton
  and clip bytes plus the glTF skin. Joints are matched by pose (`matchJointOrder`), and mismatched joint
  counts, ambiguous matches, out-of-range skin indices and over-limit skins throw before anything draws.
  Ozz poses are relative to the skeleton root, so the match ignores the static root transform.
- `desktop/ui/app.js`: an entity with `animation` (`skeleton`, `clip` as project .ozz paths) and a `mesh`
  gets a live palette during Play. The renderer's `boneMatrices` path draws its skinned primitives. Stop
  disposes the Ozz handles. A bad archive stops Play with the reason in the console.
- `desktop/src-tauri/src/assets.rs`: .ozz files can be imported. Headers must be `0x01` plus `ozz-skeleton`
  or `ozz-animation` and a NUL.
- `desktop/src-tauri/src/project.rs`: `animation` component, saved and loaded, validated (needs a mesh,
  .ozz under assets/, no escape paths), and included in missing-asset checks.
- `scripts/build-desktop-ui.mjs`: copies the Ozz modules and `assets/wasm/ozz.wasm` into the editor bundle.

## P3: 3D enemy in Play mode (vertical slice)
- `src/game/gameplay/enemy-3d.ts` (new): `Enemy3D` uses `EnemyAI` for patrol, chase, attack and return.
  - Line of sight is a Jolt raycast (`World3D.raycast`) from eye to eye. Solid bodies block it.
  - Sight has a memory window, so a chase survives a corner for a short time.
  - Without a clear line, the chase follows an A* path over the navmesh (`NavMesh.findPath`).
  - Melee uses the `meleeHit` cone and reach, and damage goes through `Health` (invulnerability frames).
  - The AI's attack cooldown spaces the swings.
  - `navMeshFromTops` builds the navmesh from static box top faces at ground height. Taller boxes (walls)
    are skipped, so they are not walked on.
- `src/game/recast-navigation/index.ts`: fixes `findPath` returning the goal instead of the start when
  start and goal share one polygon.
- `desktop/src-tauri/src/project.rs`: `enemy` component (speed, detectRange, loseRange, attackRange,
  attackCooldown, damage, patrolRadius), validated for range order and finite numbers, root entities only.
- `desktop/ui/app.js`: enemies start, step and stop with Play. Hero health is 100 with 0.3 s invulnerability.
  `winterEditor.enemies()` and `heroHealth()` expose state for the tests.

## Logo
- \`docs/assets/winter-logo.png\` replaced with the new polar bear artwork (PNG, 960 x 1033). The README and
  manifest already point at this path. \`desktop/src-tauri/icons/\` was not regenerated.

## Repairs needed to build the desktop crate at all
At HEAD `desktop/src-tauri` did not compile, and its tests could not run:
- `project.rs` had `//!` inner doc comments in the middle of the file.
- `TOOL_REGISTRY` was a `static` built with function calls, so it could not be a static initializer.
  It is now `tool_registry()`, which nothing else used.
- The core project, scene and asset code (`ProjectError`, `create_project`, `Scene`, ...) was missing
  from `project.rs` after commits 7733bc4 and 2a082fc overwrote it. It is restored from 85a8575, with the
  AI settings and tool registry from HEAD appended.
- `tauri::api::path::data_dir` no longer exists in Tauri 2. It is replaced by a small per-platform helper.
- `main.rs` lost the project, scene and asset commands. They are restored from 85a8575. The AI commands
  from HEAD are kept.
- `project_threejs_launch` is called by the UI but has never existed in any commit. It is now registered and
  returns "not available in this build", so the UI logs the reason. No Vite launcher was invented.
- `ai_generate_code`, `ai_explain_code` and `ai_edit_file` returned fake success strings. They now return
  "not connected in this build; no model was called". No HTTP client is in the crate, so real calls need a
  dependency decision first.
- `ai_test_connection` said "configured" as if it had checked the provider. It now says the settings look
  valid and the provider was not contacted.

## Verify
```
npm ci
npm test                 # build + 273 Node tests
npm run test:play        # build + 5 headless Chromium Play-mode tests (needs Chrome, or @sparticuz/chromium)
cd desktop/src-tauri && cargo test    # 25 Rust tests (needs GTK/WebKit dev packages on Linux)
```

## Not verified here
- **Windows**: not run. The desktop build and its tests were only run on Linux.
- **Real Tauri shell**: the browser tests mock the Tauri backend. The binary IPC path of `asset_read` is only
  checked by its Rust unit tests and the mock.
- **Ozz rendering**: the browser test checks the clock, the palette changing, and skinned draw calls. It does
  not inspect pixels.
- `npm run test:render` (the other browser suites) was not run for this patch.

## Known limits (next increment)
- Navigation comes from box tops only. There is no Recast tile build and no obstacle carving. Adjacent tiles must
  share full edges to link.
- Enemies stay at their authored height on flat ground. There is no crowd or avoidance between agents.
- Enemies and animations have no inspector editing. The scene JSON is authored by hand, or through the AI tools
  once those exist.
- Hero max health is fixed at 100. The enemy's visual pose is the bind pose; only the Ozz character animates.
- The AI code tools are not connected. They return explicit errors until a model client is added.
- The Three.js ("summer") project preview is not implemented.
