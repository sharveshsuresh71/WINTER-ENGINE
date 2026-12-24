// Combat foundation: health, damage with invulnerability frames, attack cooldowns, melee hit tests, knockback.
// Pure logic. Animation timing and damage numbers are decided by the caller.

export interface DamageResult { applied: number; killed: boolean; ignored: boolean }

export class Health {
  private current: number;
  private invulnerableUntil = -Infinity;

  constructor(readonly max: number, private readonly iframeSeconds = 0) {
    if (!(max > 0)) throw new RangeError('Max health must be > 0');
    this.current = max;
  }

  get value(): number { return this.current; }
  get dead(): boolean { return this.current <= 0; }

  /** Damage at time `now` (seconds). Ignored while invulnerable or dead. */
  damage(amount: number, now: number): DamageResult {
    if (!(amount >= 0)) throw new RangeError('Damage must be >= 0');
    if (this.dead || now < this.invulnerableUntil) return { applied: 0, killed: false, ignored: true };
    const before = this.current;
    this.current = Math.max(0, this.current - amount);
    this.invulnerableUntil = now + this.iframeSeconds;
    return { applied: before - this.current, killed: before > 0 && this.current === 0, ignored: false };
  }

  heal(amount: number): void {
    if (!(amount >= 0)) throw new RangeError('Heal must be >= 0');
    if (!this.dead) this.current = Math.min(this.max, this.current + amount);
  }

  reset(): void {
    this.current = this.max;
    this.invulnerableUntil = -Infinity;
  }
}

export class Cooldown {
  private remaining = 0;
  constructor(readonly seconds: number) {
    if (!(seconds >= 0)) throw new RangeError('Cooldown must be >= 0');
  }
  get ready(): boolean { return this.remaining <= 0; }
  tick(dt: number): void { this.remaining = Math.max(0, this.remaining - Math.max(0, dt)); }
  /** Start the cooldown if ready. Returns whether the action fired. */
  trigger(): boolean {
    if (!this.ready) return false;
    this.remaining = this.seconds;
    return true;
  }
}

export type V3 = [number, number, number];

/**
 * Melee test: is the target inside a forward cone in front of the attacker, within reach?
 * `forward` must be a horizontal direction (y ignored); arc is the full cone angle in degrees.
 */
export function meleeHit(
  attacker: { position: V3; forward: V3 },
  target: { position: V3; radius: number },
  reach: number,
  arcDegrees: number,
): boolean {
  const dx = target.position[0] - attacker.position[0];
  const dz = target.position[2] - attacker.position[2];
  const d = Math.hypot(dx, dz);
  if (d > reach + target.radius) return false;
  if (d <= target.radius) return true; // overlapping: always a hit
  const fl = Math.hypot(attacker.forward[0], attacker.forward[2]);
  if (fl < 1e-9) return false;
  const cos = (dx * attacker.forward[0] + dz * attacker.forward[2]) / (d * fl);
  return cos >= Math.cos((arcDegrees / 2) * Math.PI / 180);
}

/** Horizontal knockback impulse pushing the target away from the attacker. */
export function knockback(attacker: V3, target: V3, force: number): V3 {
  const dx = target[0] - attacker[0];
  const dz = target[2] - attacker[2];
  const d = Math.hypot(dx, dz);
  if (d < 1e-9) return [0, 0, 0];
  return [(dx / d) * force, 0, (dz / d) * force];
}
