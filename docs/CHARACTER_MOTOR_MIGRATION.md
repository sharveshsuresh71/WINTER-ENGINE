# Legacy CharacterMotor removal: test mapping

`src/game/runtime/character-motor.ts` (a pure capsule motor driven by injected sweep and ground queries) has been removed. The authoritative controller is the Jolt CharacterVirtual in `src/physics/world3d.ts`. The gameplay adapter is `src/game/gameplay/character-controller.ts`.

Every behavioural test that ran on the motor now runs on the real Jolt controller in `test/phase4-jolt-controller.test.js`. Thresholds are the originals.

| Old test (file) | Replacement (phase4-jolt-controller.test.js) | Status |
|---|---|---|
| controller walks on the floor at walk speed and sprints faster (phase4-gameplay) | "controller walks on the floor at walk speed and sprints about twice as fast" | carried over, same thresholds |
| controller falls to the floor and lands with zero vertical velocity | "controller falls to the floor and lands with zero vertical velocity" | carried over |
| jump rises from the ground, peaks, and lands again | "jump rises from the ground, peaks, and lands again" | carried over |
| holding jump in the air does not jump again | "holding jump in the air does not jump again" | carried over, asserts the jump() return value |
| a wall stops horizontal movement and reports blocked | "a wall stops horizontal movement: the character never passes the wall face" | CHANGED: the Jolt controller has no `blocked` flag. The replacement checks the stronger geometric fact (it never crosses the face and does reach the wall). |
| zero or negative dt leaves the state unchanged | "zero dt leaves the controller where it is" | carried over (zero dt only; negative dt is rejected by the physics world) |
| motor: allowSnap=false leaves the character airborne (phase4-gameplay) | "a rising character is not snapped back down to the floor" | CHANGED: `allowSnap` is a motor internal. The replacement checks the behaviour it protected: a rising character stays airborne. |
| character motor walks on a walkable slope and steps onto a low ledge (runtime-systems) | "a walkable slope is climbed and stays grounded" and "a low ledge (0.3 m, under stepHeight 0.4) is stepped onto" | CHANGED: the old test used stubbed sweep and ground results. The replacements use real geometry. The ledge test measures height while on the ledge (x 2–3), not after walking off it. |
| motor test: `calls === 3` sweep count | none | DROPPED: counts internal sweep calls, an implementation detail the Jolt controller does not expose. |
| moveDirection tests (phase4-gameplay) | kept in phase4-gameplay.test.js (pure function, still exported) | carried over |
| locomotion state machine tests (phase4-gameplay) | kept, unchanged | carried over |

Test totals after the migration: phase4-gameplay, runtime-systems and phase4-jolt-controller: 41 pass, 0 fail.
