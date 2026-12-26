# WINTER Phase 3 + Phase 4 fix — verification

## Changed
- src/physics/world3d.ts: assertCapacity() shared by addBody and createCharacterController. Rejects before any allocation when bodies + controllers >= maxBodies. Previously no JS check existed; Jolt CreateBody on a full pool was unchecked.
- dist/physics/world3d.js, .d.ts: rebuilt via `npm run build:winter` (exit 0).
- test/body-limit.test.js: 9 tests, boundary at/below/above for rigid bodies and controllers, shared budget, capacity freed by removeBody and dispose.

## Results
- `node --test test/body-limit.test.js`: 9 pass, 0 fail.
- `node --test test/*.test.js`: 365 tests, 364 pass, 1 fail, 0 skipped. Failure: toolchain.test.js "ignoreDeprecations matches the installed TypeScript major version" (TypeScript 5.9.3 installed, tsconfig expects 6.0). Environment; fix with a clean install of the lockfile.
- `npm run build:winter`: pass.

## Not verified
- Browser suite (Chromium not installed). Rendered animation not verified.
- Animated ancestors: not implemented. Loader rejects animated nodes above the skeleton root. UAL ancestors are static, so this asset does not test that path.
- UAL: 53 joints, 2 static ancestors (RootNode, Rig) verified by parsing GLB JSON. Rest-pose palette, 0.931 m displacement, playback: not verified.
- Rust: not changed, not checked (cargo not installed).
- Phase 5: not started.
