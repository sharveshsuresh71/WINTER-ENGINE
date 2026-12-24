# Phase 4 — gameplay foundation (partial)

## Built and tested (Node, `test/phase4-gameplay.test.js`, 29 tests)
- **Character controller** (`src/game/gameplay/character-controller.ts`): camera-relative movement, walk and sprint, gravity, jump, terminal velocity. Drives the existing `CharacterMotor`, so walls and floor use its sweep and ground queries.
- **Locomotion state machine** (`locomotion-states.ts`): idle, walk, run, jump, fall, land. Ground-to-ground changes have a minimum hold, so speed flicker is rate-limited. It chooses the state and crossfade time only.
- **Enemy AI** (`enemy-ai.ts`): patrol, chase, attack, return. Built on the steering behaviours in `src/game/ai/steering.ts` (pursue, arrive, avoidCircles). Chase needs line of sight, and attack has a cooldown. Damage is not applied here.
- **Combat foundation** (`combat.ts`): `Health` with invulnerability frames, `Cooldown`, `meleeHit` (forward cone and reach), and horizontal `knockback`.
- **Audio cues** (`audio-cues.ts`): maps gameplay events to sounds through a `SoundSink` interface. `AudioEngine.play` fits this interface. Footstep spacing, surface-specific sounds, heavy hits, pitch variation.

## Fixed along the way
- `CharacterMotor.move` took an optional `allowSnap` flag, default `true`, so existing callers are unchanged. The controller passes `false` while rising. Before, the floor snap cancelled every jump in the frame it started.
- The controller's vertical velocity is integrated, not derived from the snapped position. Before, a floor snap was fed back as a fall speed of about 25 m/s and the character fell through the floor.
- Enemy AI now goes straight to attack when a target is already in attack range, rather than chasing for one frame first.

## Test status
- `npm test`: 245 pass, 0 fail (216 before this work, plus 29 new).
- `npm run build`: clean under `strict`.

## Not built or not verified
- **Animation integration:** locomotion states are chosen but not yet connected to `CharacterPlayer` or the mixer. CesiumMan has one clip, so there are no real idle, walk, or run clips to play.
- **Browser and audio:** nothing has been run in a browser, and no sound has been heard. Node tests check the logic only, not sound output, input latency, or frame time.
- **Physics wiring:** the controller uses its own query interface. It is not yet connected to the Jolt world (`world3d.js` still has its own capsule controller). Enemy line of sight is an input, not a raycast.
- **Enemy AI:** 2D only (x and z). No navmesh path finding (Recast is present but unused here).
- **Combat:** no animation-driven hitboxes or hit windows. Damage numbers and timing are the caller's job.
- **Not in the user's Phase 4 list but in the roadmap:** IK, third-person and first-person camera, input mapping, save/load, checkpoints.
- **Not yet in the editor:** none of these modules is wired into the desktop Play mode.


## Continuation correction

See `PHASE4_CONTINUATION_REPORT.md` for the follow-up verification. The supplied archive contained a syntax error in `desktop/ui/app.js` (`if result.canceled`) which has been corrected to `if (result.canceled)`. The 29 focused Phase 4 logic tests pass against the checked-in `dist` output. Full build/browser verification and the integration gaps remain open; Phase 4 should not yet be marked complete.
