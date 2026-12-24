// Phase 4 gameplay tests (Node, no browser). They cover logic only: nothing here measures real
// input latency, frame time, or what the player hears. The controller runs the real CharacterMotor
// against a flat floor and an optional wall; no physics engine is involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepController, createControllerState, moveDirection,
  LocomotionMachine,
  EnemyAI,
  Health, Cooldown, meleeHit, knockback,
  AudioCueRouter,
} from '../dist/game/gameplay/index.js';

const DT = 1 / 60;
const RADIUS = 0.3;
const HEIGHT = 1.8;
const CONFIG = {
  walkSpeed: 3, sprintSpeed: 6, jumpSpeed: 5, gravity: 14, terminalSpeed: 40,
  motor: { radius: RADIUS, height: HEIGHT, maxSlopeDegrees: 48, stepHeight: 0.35, snapDistance: 0.25 },
};

// Flat floor at y = 0. Optional wall: a vertical plane at x = wallX that blocks movement from the -x side.
function world({ wallX = Infinity } = {}) {
  return {
    sweep(from, to) {
      const limit = wallX - RADIUS;
      if (from[0] <= limit && to[0] > limit) {
        const fraction = (limit - from[0]) / (to[0] - from[0]);
        return { fraction, normal: [-1, 0, 0] };
      }
      return null;
    },
    ground(origin, distance) {
      if (origin[1] - distance > 0) return null;
      return { point: [origin[0], 0, origin[2]], normal: [0, 1, 0], distance: origin[1] };
    },
  };
}

function run(state, input, seconds, q, yaw = 0) {
  let s = state;
  for (let i = 0; i < Math.round(seconds / DT); i++) s = stepController(s, input, yaw, DT, q, CONFIG);
  return s;
}

const IDLE = { moveX: 0, moveZ: 0, jump: false, sprint: false };
const FWD = { moveX: 0, moveZ: 1, jump: false, sprint: false };

// ---------- character controller ----------

test('moveDirection: yaw 0 faces -Z, yaw pi/2 faces +X, and diagonals are normalised', () => {
  const [fx, fz] = moveDirection({ moveX: 0, moveZ: 1 }, 0);
  assert.ok(Math.abs(fx) < 1e-9 && Math.abs(fz + 1) < 1e-9);
  const [px, pz] = moveDirection({ moveX: 0, moveZ: 1 }, Math.PI / 2);
  assert.ok(Math.abs(px - 1) < 1e-9 && Math.abs(pz) < 1e-9);
  const [dx, dz] = moveDirection({ moveX: 1, moveZ: 1 }, 0);
  assert.ok(Math.hypot(dx, dz) <= 1 + 1e-9);
});

test('controller walks on the floor at walk speed and sprints faster', () => {
  const q = world();
  const start = createControllerState([0, 0, 0]);
  const walked = run(start, FWD, 1, q);
  assert.ok(walked.grounded, 'stays grounded');
  assert.ok(Math.abs(-walked.position[2] - CONFIG.walkSpeed) < 0.05, `walk distance ${-walked.position[2]}`);
  const sprinted = run(start, { ...FWD, sprint: true }, 1, q);
  assert.ok(-sprinted.position[2] > -walked.position[2] * 1.9, 'sprint is about twice walk speed');
});

test('controller falls to the floor and lands with zero vertical velocity', () => {
  const q = world();
  const high = createControllerState([0, 3, 0]);
  const landed = run(high, IDLE, 1, q);
  assert.ok(landed.grounded);
  assert.ok(Math.abs(landed.position[1]) < 0.3, `y ${landed.position[1]}`);
  assert.equal(landed.velocity[1], 0);
});

test('jump rises from the ground, peaks, and lands again', () => {
  const q = world();
  let s = run(createControllerState([0, 0, 0]), IDLE, 0.2, q);
  assert.ok(s.grounded);
  s = stepController(s, { ...IDLE, jump: true }, 0, DT, q, CONFIG);
  assert.ok(s.velocity[1] > 0, 'upward after jump');
  assert.ok(!s.grounded);
  let peak = s.position[1];
  for (let i = 0; i < 120 && !s.grounded; i++) {
    s = stepController(s, IDLE, 0, DT, q, CONFIG);
    peak = Math.max(peak, s.position[1]);
  }
  assert.ok(peak > 0.5, `peak ${peak}`);
  assert.ok(s.grounded, 'lands again');
});

test('holding jump in the air does not jump again (no air jumps)', () => {
  const q = world();
  let s = run(createControllerState([0, 0, 0]), IDLE, 0.2, q);
  s = stepController(s, { ...IDLE, jump: true }, 0, DT, q, CONFIG);
  s = run(s, { ...IDLE, jump: true }, 0.05, q);
  assert.ok(s.position[1] < 1.0 && s.velocity[1] < CONFIG.jumpSpeed);
});

test('a wall stops horizontal movement and reports blocked', () => {
  const q = world({ wallX: 1 });
  const s = run(createControllerState([0, 0, 0]), { moveX: 1, moveZ: 0, jump: false, sprint: false }, 1, q, 0);
  assert.ok(s.blocked, 'blocked');
  assert.ok(s.position[0] <= 1 - RADIUS + 1e-6, `x ${s.position[0]} past wall`);
});

test('zero or negative dt leaves the state unchanged', () => {
  const s0 = createControllerState([1, 0, 2]);
  assert.equal(stepController(s0, FWD, 0, 0, world(), CONFIG), s0);
});

// ---------- locomotion state machine ----------

const LOCO = { walkSpeed: 3, sprintSpeed: 6 };
const grounded = (vx, vy = 0, vz = 0) => ({ grounded: true, velocity: [vx, vy, vz] });

test('locomotion: idle, walk and run are chosen from ground speed', () => {
  const m = new LocomotionMachine(LOCO);
  for (let i = 0; i < 30; i++) m.update(grounded(0), DT);
  assert.equal(m.state, 'idle');
  for (let i = 0; i < 30; i++) m.update(grounded(3), DT);
  assert.equal(m.state, 'walk');
  for (let i = 0; i < 30; i++) m.update(grounded(6), DT);
  assert.equal(m.state, 'run');
});

test('locomotion: a ground state needs a minimum hold, so speed flicker is rate-limited', () => {
  const m = new LocomotionMachine(LOCO);
  for (let i = 0; i < 30; i++) m.update(grounded(3), DT);
  assert.equal(m.state, 'walk');
  let changes = 0;
  const frames = 120; // 2 seconds of speed alternating every frame
  for (let i = 0; i < frames; i++) {
    if (m.update(grounded(i % 2 ? 6 : 3), DT).changed) changes++;
  }
  // Minimum hold is 0.12 s, so at most one change per ~7 frames, never one per frame.
  assert.ok(changes <= Math.ceil(2 / 0.12) + 1, `changes ${changes}`);
  assert.ok(changes < frames / 4, 'far fewer clip changes than frames');
});

test('locomotion: jump while rising, fall while descending, land on touchdown then resume', () => {
  const m = new LocomotionMachine(LOCO);
  for (let i = 0; i < 30; i++) m.update(grounded(0), DT);
  assert.equal(m.update({ grounded: false, velocity: [0, 4, 0] }, DT).state, 'jump');
  assert.equal(m.update({ grounded: false, velocity: [0, -4, 0] }, DT).state, 'fall');
  assert.equal(m.update(grounded(0), DT).state, 'land');
  // After the land timer, the machine returns to a ground state (idle here).
  let last = 'land';
  for (let i = 0; i < 60; i++) last = m.update(grounded(0), DT).state;
  assert.equal(last, 'idle');
});

test('locomotion: invalid speeds are rejected', () => {
  assert.throws(() => new LocomotionMachine({ walkSpeed: 0, sprintSpeed: 6 }), RangeError);
  assert.throws(() => new LocomotionMachine({ walkSpeed: 5, sprintSpeed: 2 }), RangeError);
});

// ---------- enemy AI ----------

const ENEMY = {
  maxSpeed: 3, detectRange: 10, loseRange: 15, attackRange: 1.5, attackCooldown: 1,
  patrolPoints: [{ x: 0, y: 0 }, { x: 8, y: 0 }],
};
const at = (x, y = 0) => ({ position: { x, y }, velocity: { x: 0, y: 0 } });

test('enemy: patrols toward its waypoint when no target is visible', () => {
  const ai = new EnemyAI(ENEMY);
  const u = ai.update(at(-3), null, false, [], DT);
  assert.equal(u.state, 'patrol');
  assert.ok(u.desiredVelocity.x > 0, 'heads toward (0,0)');
});

test('enemy: chases only with line of sight inside detect range', () => {
  const ai = new EnemyAI(ENEMY);
  const target = at(6);
  assert.equal(ai.update(at(0), target, false, [], DT).state, 'patrol', 'no chase without sight');
  assert.equal(ai.update(at(0), target, true, [], DT).state, 'chase');
  assert.equal(ai.update(at(0), at(50), true, [], DT).state, 'patrol', 'no chase outside range');
});

test('enemy: attacks once inside attack range, then waits for the cooldown', () => {
  const ai = new EnemyAI(ENEMY);
  const target = at(1);
  const first = ai.update(at(0), target, true, [], DT);
  assert.equal(first.state, 'attack');
  assert.equal(first.attack, true);
  assert.equal(ai.update(at(0), target, true, [], DT).attack, false, 'no second attack during cooldown');
  let fired = 0;
  for (let i = 0; i < 65; i++) if (ai.update(at(0), target, true, [], DT).attack) fired++;
  assert.equal(fired, 1, 'a second attack after the one-second cooldown');
});

test('enemy: gives up beyond the lose range and returns home, then patrols again', () => {
  const ai = new EnemyAI(ENEMY);
  // Start away from home (home is the nearest patrol point at x=0), so returning takes time.
  ai.update(at(3), at(6), true, [], DT);
  assert.equal(ai.state, 'chase');
  assert.equal(ai.update(at(3), at(30), true, [], DT).state, 'return');
  let s = 'return';
  for (let i = 0; i < 900 && s !== 'patrol'; i++) s = ai.update(at(Math.max(0, 3 - i * 0.05)), null, false, [], DT).state;
  assert.equal(s, 'patrol');
});

test('enemy: an obstacle ahead deflects the desired velocity sideways', () => {
  const ai = new EnemyAI({ ...ENEMY, patrolPoints: [{ x: 0, y: 0 }, { x: 8, y: 0 }] });
  const clear = ai.update(at(-3), null, false, [], DT).desiredVelocity;
  const ai2 = new EnemyAI({ ...ENEMY, patrolPoints: [{ x: 0, y: 0 }, { x: 8, y: 0 }] });
  const blocked = ai2.update(at(-3), null, false, [{ x: -1.5, y: 0, r: 0.5 }], DT).desiredVelocity;
  assert.ok(Math.abs(clear.y) < 1e-9);
  assert.ok(Math.abs(blocked.y) > 0.1, `deflected sideways ${blocked.y}`);
});

test('enemy: config validation rejects bad ranges and empty patrols', () => {
  assert.throws(() => new EnemyAI({ ...ENEMY, patrolPoints: [] }), RangeError);
  assert.throws(() => new EnemyAI({ ...ENEMY, loseRange: 5 }), RangeError);
  assert.throws(() => new EnemyAI({ ...ENEMY, attackRange: 20 }), RangeError);
});

// ---------- combat ----------

test('health: damage reduces HP, kills once, and ignores hits while dead or invulnerable', () => {
  const h = new Health(10, 0.5);
  const a = h.damage(3, 0);
  assert.deepEqual([a.applied, a.killed, a.ignored], [3, false, false]);
  assert.equal(h.damage(3, 0.2).ignored, true, 'i-frames block the second hit');
  const b = h.damage(3, 1);
  assert.equal(b.applied, 3);
  assert.equal(h.damage(100, 2).killed, true);
  assert.equal(h.dead, true);
  assert.equal(h.damage(5, 3).ignored, true, 'dead targets take no damage');
});

test('health: heal caps at max, and reset restores full health', () => {
  const h = new Health(10);
  h.damage(4, 0);
  h.heal(100);
  assert.equal(h.value, 10);
  h.damage(10, 0);
  h.reset();
  assert.equal(h.value, 10);
  assert.equal(h.dead, false);
  assert.throws(() => h.damage(-1, 0), RangeError);
});

test('cooldown: trigger fires once and then waits for tick', () => {
  const c = new Cooldown(0.5);
  assert.equal(c.trigger(), true);
  assert.equal(c.trigger(), false);
  c.tick(0.3);
  assert.equal(c.ready, false);
  c.tick(0.3);
  assert.equal(c.trigger(), true);
});

test('melee: hits inside the forward cone and within reach, misses behind or out of reach', () => {
  const att = { position: [0, 0, 0], forward: [0, 0, -1] };
  assert.equal(meleeHit(att, { position: [0, 0, -1.5], radius: 0.4 }, 2, 90), true, 'in front');
  assert.equal(meleeHit(att, { position: [0, 0, 1.5], radius: 0.4 }, 2, 90), false, 'behind');
  assert.equal(meleeHit(att, { position: [0, 0, -5], radius: 0.4 }, 2, 90), false, 'out of reach');
  assert.equal(meleeHit(att, { position: [1.5, 0, -0.2], radius: 0.4 }, 2, 60), false, 'outside the arc');
  assert.equal(meleeHit(att, { position: [0.1, 0, 0.1], radius: 0.4 }, 2, 90), true, 'overlapping always hits');
});

test('knockback pushes horizontally away from the attacker', () => {
  const [kx, ky, kz] = knockback([0, 0, 0], [2, 0, 0], 5);
  assert.ok(Math.abs(kx - 5) < 1e-9 && ky === 0 && Math.abs(kz) < 1e-9);
  assert.deepEqual(knockback([1, 0, 1], [1, 0, 1], 5), [0, 0, 0]);
});

// ---------- audio cues ----------

function sink() {
  const calls = [];
  return { calls, play(id, opts) { calls.push({ id, opts }); return {}; } };
}
const SOUNDS = { 'footstep': 'step', 'footstep:stone': 'step_stone', jump: 'jump', land: 'land', swing: 'swing', hit: 'hit', 'hit:heavy': 'hit_heavy' };

test('audio: footsteps are spaced by the interval; time must pass before the next one', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: SOUNDS, footstepInterval: 0.3 }, () => 0.5);
  assert.equal(r.handle({ type: 'footstep' }), true);
  assert.equal(r.handle({ type: 'footstep' }), false, 'too soon');
  r.tick(0.31);
  assert.equal(r.handle({ type: 'footstep' }), true);
  assert.equal(s.calls.length, 2);
});

test('audio: surface-specific footsteps use their own sound and fall back to the generic one', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: SOUNDS, footstepInterval: 0 }, () => 0.5);
  r.handle({ type: 'footstep', surface: 'stone' });
  r.handle({ type: 'footstep', surface: 'snow' });
  assert.deepEqual(s.calls.map((c) => c.id), ['step_stone', 'step']);
});

test('audio: unmapped events are silent and return false', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: { jump: 'jump' } }, () => 0.5);
  assert.equal(r.handle({ type: 'death' }), false);
  assert.equal(r.handle({ type: 'swing' }), false);
  assert.equal(s.calls.length, 0);
});

test('audio: heavy hits use the heavy sound and a higher volume', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: SOUNDS }, () => 0.5);
  r.handle({ type: 'hit' });
  r.handle({ type: 'hit', heavy: true });
  assert.deepEqual(s.calls.map((c) => c.id), ['hit', 'hit_heavy']);
  assert.ok(s.calls[1].opts.volume > s.calls[0].opts.volume);
});

test('audio: pitch variation stays within the configured fraction', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: SOUNDS, pitchVariation: 0.1, footstepInterval: 0 }, () => 0);
  r.handle({ type: 'footstep' });
  assert.ok(Math.abs(s.calls[0].opts.rate - 0.9) < 1e-9);
  const s2 = sink();
  const r2 = new AudioCueRouter(s2, { sounds: SOUNDS, pitchVariation: 0.1 }, () => 0.9999);
  r2.handle({ type: 'swing' });
  assert.ok(s2.calls[0].opts.rate <= 1.1 + 1e-9 && s2.calls[0].opts.rate >= 1);
});

test('audio: landing volume scales with impact and is capped at 1', () => {
  const s = sink();
  const r = new AudioCueRouter(s, { sounds: SOUNDS }, () => 0.5);
  r.handle({ type: 'land', impact: 1 });
  r.handle({ type: 'land', impact: 100 });
  assert.ok(s.calls[0].opts.volume < s.calls[1].opts.volume);
  assert.equal(s.calls[1].opts.volume, 1);
});

// ---------- motor snap flag (used by the controller while rising) ----------

test('motor: allowSnap=false leaves the character airborne above the floor', async () => {
  const { CharacterMotor } = await import('../dist/game/runtime/character-motor.js');
  const m = new CharacterMotor({ radius: RADIUS, height: HEIGHT });
  const q = world();
  const snapped = m.move([0, 0.1, 0], [0, 0, 0], q, true);
  const free = m.move([0, 0.1, 0], [0, 0, 0], q, false);
  assert.equal(snapped.grounded, true);
  assert.equal(free.grounded, false);
  assert.ok(Math.abs(free.position[1] - 0.1) < 1e-9, 'no snap applied');
});
