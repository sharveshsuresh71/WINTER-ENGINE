# Step 3: rigged UAL character driven by movement (status)

Asset: assets/characters/UAL/ual.glb (Quaternius Universal Animation Library, CC0, converted from ual.fbx with Assimp 5). 53 joints, 46 clips, 2 skinned primitives.

| Item | Status | Evidence |
|---|---|---|
| Rigged model loads (skin, joints, 46 clips) | WORKING | test/phase4-animation-ual.test.js |
| Required clips (idle, walk, run, jump, fall, land) | WORKING | same test. Fall uses Rig|Jump_Loop; the library has no separate fall clip. |
| Animated static ancestor 'Rig' (identity tracks, removed so the loader accepts it) | WORKING | all 138 removed channels verified identity first |
| Renderer skin palette limit 48 -> 64 bones | WORKING | renderer.ts uBones[64]; UAL needs 53 |
| Cross-fade snapped the outgoing clip (clock reset) | FIXED | animation.ts keeps a clock per clip; 31/31 existing animation tests still pass |
| Loader did not give the skeleton its inverse bind matrices (cause of the GPU defect) | FIXED | gltf.ts sets skeleton.inverseBindMatrices; regression test "the loader gives the skeleton its inverse bind matrices..." |
| Movement chooses clips (LocomotionMachine -> CharacterAnimator) | WORKING | test/phase4-animation-ual.test.js "real movement drives the clips" |
| Cross-fade does not snap | WORKING | "a clip change cross-fades..." |
| Two characters animate independently | WORKING | "two characters animate independently" |
| Rest pose palette is the identity | WORKING | regression test (deviation < 1e-3) |
| GPU render of animated poses | WORKING | evidence/after-fix-idle.png, after-fix-walk.png (upright, clean, distinct) |
| Pose correctness in the browser | WORKING | test/ual-character.browser.test.mjs: idle hands hang below the shoulders; walk separates the feet by more than 0.15 m; idle keeps them level (< 0.05 m); frames differ and are not blank |
| Rig orientation | WORKING | the rig is Z-up; the example rotates it -90 degrees about X |
| Defect history | kept | evidence/before-fix-idle.png and before-fix-walk.png show the stretched mesh before the loader fix |

Diagnosis: the generic palette (buildSkinPalette) reads skeleton.inverseBindMatrices. The loader kept them only on the skin, so every palette lacked the bind offset. CPU skinning with the same palette reproduced the defect, which ruled out the GPU shader. The fix is in the loader.

Scope notes: the example and tests use the glTF loader's generic path, not the CesiumMan Ozz path. The CesiumMan browser tests still pass after the loader change.
