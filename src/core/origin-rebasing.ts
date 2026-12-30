// Origin rebasing: large-world coordinate support for WINTER.
//
// The engine uses a stable world-coordinate system. The "origin" is the point (0,0,0) in this
// system. As the player travels far from the origin, floating-point precision degrades, causing
// jitter in rendering and physics. Origin rebasing shifts the origin closer to the player, keeping
// all entity coordinates in a high-precision range near zero.
//
// Usage:
//   const rebaser = new OriginRebaser();
//   rebaser.rebase(newOrigin); // shifts all registered objects by -newOrigin
//   rebaser.worldToLocal(worldPos); // convert world coords to local (relative to origin)
//   rebaser.localToWorld(localPos); // convert local coords to world
//
// After rebasing, saved/exported coordinates remain stable because the scene stores world coords,
// and the origin is stored separately. On reload, the origin is restored and objects are placed
// back at their world coordinates.

export type Vec3 = [number, number, number];

/**
 * OriginRebaser: manages a stable world-coordinate system with origin tracking and rebasing.
 *
 * All entity positions, physics bodies, navigation data, and camera positions are stored in world
 * coordinates. When the origin is rebased, all registered objects are shifted by the negative of
 * the new origin, keeping coordinates near zero for maximum floating-point precision.
 *
 * Saved/exported scenes store world coordinates, not local coordinates, so rebasing is transparent
 * to save/load. The active origin is stored separately and restored on reload.
 */
export type RebaseListener = (origin: Vec3) => void;

export class OriginRebaser {
  private origin: Vec3 = [0, 0, 0];
  private listeners = new Set<RebaseListener>();
  private _rebaseCount = 0;

  /** Get the current active origin in world coordinates. */
  getOrigin(): Vec3 {
    return [...this.origin];
  }

  /** Set the origin to a specific world position without rebasing objects. */
  setOrigin(origin: Vec3): void {
    this.origin = [...origin];
  }

  /**
   * Rebase the origin to a new world position. All registered listeners are notified with the
   * new origin, so they can shift their objects accordingly. Relative positions between objects
   * are preserved.
   *
   * @param newOrigin - The new world position to use as origin (0,0,0).
   */
  rebase(newOrigin: Vec3): void {
    this.origin = [...newOrigin];
    this._rebaseCount++;
    for (const listener of this.listeners) {
      listener(this.origin);
    }
  }

  /** Register a listener to be notified on every rebase. Returns an unsubscribe function. */
  onRebaseEvent(listener: RebaseListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Convert world coordinates to local coordinates relative to the current origin. */
  worldToLocal(world: Vec3): Vec3 {
    return [
      world[0] - this.origin[0],
      world[1] - this.origin[1],
      world[2] - this.origin[2],
    ];
  }

  /** Convert local coordinates back to world coordinates. */
  localToWorld(local: Vec3): Vec3 {
    return [
      local[0] + this.origin[0],
      local[1] + this.origin[1],
      local[2] + this.origin[2],
    ];
  }

  /** Rebase a position vector by the current origin shift. */
  rebasePosition(worldPos: Vec3): Vec3 {
    return this.worldToLocal(worldPos);
  }

  /** Get the total number of rebases performed. */
  get rebaseCount(): number {
    return this._rebaseCount;
  }

  /** Serialize origin state for save/export. Returns world coordinates of the origin. */
  serialize(): { origin: Vec3; rebaseCount: number } {
    return { origin: [...this.origin], rebaseCount: this.rebaseCount };
  }

  /** Deserialize origin state from a save/export. Sets the origin without rebasing objects. */
  deserialize(data: { origin: Vec3; rebaseCount?: number }): void {
    this.origin = [...data.origin];
    if (data.rebaseCount !== undefined) {
      this._rebaseCount = data.rebaseCount;
    }
  }
}

export const originRebaser = new OriginRebaser();
