# Phase 4 step 2: character API and Play/Stop (status)

| Item | Status | Implementation | Test |
|---|---|---|---|
| Stable entity ids in gameplay events | WORKING | PlaySession.onEvent, idByHandle map (src/game/runtime/play-session.ts) | test/phase4-play-session.test.js "events report stable entity ids" |
| Landing, leaving ground, contact events with entity ids | WORKING | PlaySession.dispatch | "a jump reports leaving the ground..."; "events report stable entity ids" |
| Safe subscriptions: unsubscribe, listener errors do not stop simulation | WORKING | onEvent returns unsubscribe; listenerErrors counter | "unsubscribe stops delivery..." |
| Stop clears listeners and rejects new subscriptions | WORKING | stop() | "stop() removes every listener..." |
| Play/Stop cleanup: no leaked controllers or bodies | WORKING | stop() destroys world | "Play/Stop: 50 cycles..." (controllers and bodies back to 0) |
| Handle stability across Play/Stop | WORKING | characterEntityId is the scene id | "Play/Stop: 50 cycles keep the same entity id..." |
| Third-person sample wired to gameplay events | WORKING | examples/third-person/index.html reads characterLanded / characterLeftGround / characterContact each step | test/third-person.browser.test.mjs "Gameplay events" section (takeoff, landing, contact reported) |
| Save/load of character state | WORKING | CharacterController.saveState / restoreState (versioned, validated, JSON-safe) in src/physics/world3d.ts | test/phase4-save-load.test.js (round trip, identical continued motion, invalid snapshots rejected, disposed controllers) |
| Multiple player characters | NOT INTEGRATED | session refuses more than one character by design | none |
| Animation state changes from movement | NOT INTEGRATED | that is step 3 | none |
