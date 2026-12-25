# Winter Engine — Sample Game

A small, playable sample game for WINTER ENGINE 0.4.0. Open the `examples/winter-sample` folder in the WINTER ENGINE desktop editor, then press **Play**.

## What's in the scene

- **Floor** — a large static walkable surface.
- **Walls** — static cover that blocks line of sight (and projectiles).
- **Hero** — the player character (WASD to move, Space to jump).
- **Enemy** — patrols/chases the player, attacks in melee, and damages the hero (health bar via `winterEditor.heroHealth()`).
- **Ambience** — a looping background audio source.

## Gameplay events and audio

Play mode connects gameplay events to sound cues through `AudioCueRouter`:
- walking → footstep
- jumping → jump
- landing → land (louder for harder falls)
- enemy melee hit → hit
- hero death → death

Add `.glb` meshes and `.ozz` animations through the editor import to give the hero and enemy visual bodies.

## Controls (Play mode)

| Key | Action |
|-----|--------|
| W/A/S/D | Move (camera-relative) |
| Space | Jump |
| Esc | Stop Play |

## How to run

1. Build the engine: `npm ci && npm run build`
2. Build the editor UI: `npm run desktop:ui`
3. Build the desktop app: `cd desktop/src-tauri && cargo build`
4. Launch the app and open `examples/winter-sample` as the project folder.
5. Press **Play**.

Or open the project in the editor and use the Play/Stop toolbar.

## Notes

- Navigation is built from static box tops (no Recast tile build or obstacle carving), so the enemy walks on the floor.
- Enemy ranges satisfy `0 < attackRange < detectRange < loseRange`.
- Hero max health is 100 with 0.3 s invulnerability frames after each hit.
