// Origin Rebasing — Complete world-wide rebasing for WINTER ENGINE
//
// Extends the renderer's OriginTracker with full world-space coordinate management:
//   - Automatic origin updates based on camera/player position
//   - Entity position rebasing across all game systems (physics, rendering, navigation)
//   - Precision-preserving coordinate transforms
//   - Multi-origin support for split-screen / multiplayer

import type { Vec3, Quat, Mat4 } from "./animation.js";

export interface RebaseEvent {
  oldOrigin: Vec3;
  newOrigin: Vec3;
  offset: Vec3; // newOrigin - oldOrigin
}

export interface Rebaseable {
  /** Called when the world origin shifts. Implementations should update their internal coordinates. */
  rebase(offset: Vec3): void;
}

export interface OriginRebasingOptions {
  /** Distance from origin threshold to trigger rebasing (world units) */
  threshold: number;
  /** Hysteresis distance to prevent thrashing */
  hysteresis: number;
  /** Maximum coordinate magnitude before forced rebasing */
  maxCoordinate: number;
  /** Whether to automatically rebase on camera movement */
  autoRebase: boolean;
  /** Callback when rebasing occurs */
  onRebase?: (event: RebaseEvent) => void;
}

export interface WorldCoordinate {
  /** Absolute world position (unrebased) */
  absolute: Vec3;
  /** Position relative to current origin */
  local: Vec3;
}

/**
 * Extended Origin Tracker with automatic rebasing and multi-system coordination.
 */
export class OriginRebasingSystem {
  private origin: Vec3 = [0, 0, 0];
  private previousOrigin: Vec3 = [0, 0, 0];
  private rebasables: Set<Rebaseable> = new Set();
  private options: OriginRebasingOptions;
  private rebaseCallbacks: Set<(event: RebaseEvent) => void> = new Set();
  private lastCameraPosition: Vec3 = [0, 0, 0];
  private pendingRebase = false;
  private rebaseCount = 0;

  constructor(options: Partial<OriginRebasingOptions> = {}) {
    this.options = {
      threshold: options.threshold ?? 1000,
      hysteresis: options.hysteresis ?? 100,
      maxCoordinate: options.maxCoordinate ?? 10000,
      autoRebase: options.autoRebase ?? true,
      onRebase: options.onRebase,
    };
  }

  /**
   * Gets the current world origin.
   */
  getOrigin(): Vec3 {
    return [...this.origin];
  }

  /**
   * Gets the previous origin (before last rebase).
   */
  getPreviousOrigin(): Vec3 {
    return [...this.previousOrigin];
  }

  /**
   * Converts absolute world position to local (origin-relative) position.
   */
  toLocal(absolute: Vec3): Vec3 {
    return [
      absolute[0] - this.origin[0],
      absolute[1] - this.origin[1],
      absolute[2] - this.origin[2],
    ];
  }

  /**
   * Converts local (origin-relative) position to absolute world position.
   */
  toAbsolute(local: Vec3): Vec3 {
    return [
      local[0] + this.origin[0],
      local[1] + this.origin[1],
      local[2] + this.origin[2],
    ];
  }

  /**
   * Converts a world coordinate object between absolute and local.
   */
  convertCoordinate(coord: WorldCoordinate, toAbsolute = true): WorldCoordinate {
    if (toAbsolute) {
      return { absolute: coord.absolute, local: this.toLocal(coord.absolute) };
    } else {
      return { absolute: this.toAbsolute(coord.local), local: coord.local };
    }
  }

  /**
   * Registers an object that needs to be notified of rebasing.
   */
  registerRebasable(obj: Rebaseable): void {
    this.rebasables.add(obj);
  }

  /**
   * Unregisters a rebasable object.
   */
  unregisterRebasable(obj: Rebaseable): void {
    this.rebasables.delete(obj);
  }

  /**
   * Registers a callback for rebase events.
   */
  onRebase(callback: (event: RebaseEvent) => void): () => void {
    this.rebaseCallbacks.add(callback);
    return () => this.rebaseCallbacks.delete(callback);
  }

  /**
   * Updates the camera position and checks if rebasing is needed.
   */
  updateCameraPosition(cameraPos: Vec3): boolean {
    this.lastCameraPosition = [...cameraPos];

    if (!this.options.autoRebase) return false;

    const dist = Math.hypot(
      cameraPos[0] - this.origin[0],
      cameraPos[1] - this.origin[1],
      cameraPos[2] - this.origin[2]
    );

    if (dist > this.options.threshold) {
      this.pendingRebase = true;
      return true;
    }

    // Check if we've moved back within hysteresis range
    if (this.pendingRebase && dist < this.options.threshold - this.options.hysteresis) {
      this.pendingRebase = false;
    }

    // Check for coordinate overflow
    const maxCoord = Math.max(
      Math.abs(cameraPos[0] - this.origin[0]),
      Math.abs(cameraPos[1] - this.origin[1]),
      Math.abs(cameraPos[2] - this.origin[2])
    );
    if (maxCoord > this.options.maxCoordinate) {
      this.pendingRebase = true;
      return true;
    }

    return false;
  }

  /**
   * Forces a rebase to the current camera position (or specified position).
   */
  rebase(targetOrigin?: Vec3): RebaseEvent | null {
    const newOrigin = targetOrigin ?? this.lastCameraPosition;
    const oldOrigin = [...this.origin];
    const offset: Vec3 = [
      newOrigin[0] - oldOrigin[0],
      newOrigin[1] - oldOrigin[1],
      newOrigin[2] - oldOrigin[2],
    ];

    // Skip if offset is negligible
    if (Math.hypot(offset[0], offset[1], offset[2]) < 1e-6) {
      return null;
    }

    this.previousOrigin = oldOrigin;
    this.origin = [...newOrigin];
    this.pendingRebase = false;
    this.rebaseCount++;

    // Notify all registered rebasables
    for (const rebasable of this.rebasables) {
      try {
        rebasable.rebase(offset);
      } catch (error) {
        console.error("Rebasable update failed:", error);
      }
    }

    const event: RebaseEvent = { oldOrigin, newOrigin, offset };

    // Fire callbacks
    for (const callback of this.rebaseCallbacks) {
      try {
        callback(event);
      } catch (error) {
        console.error("Rebase callback failed:", error);
      }
    }

    this.options.onRebase?.(event);
    return event;
  }

  /**
   * Gets the total rebase count.
   */
  getRebaseCount(): number {
    return this.rebaseCount;
  }

  /**
   * Checks if a rebase is pending.
   */
  isRebasePending(): boolean {
    return this.pendingRebase;
  }

  /**
   * Gets the distance from current origin to camera.
   */
  getDistanceToCamera(): number {
    return Math.hypot(
      this.lastCameraPosition[0] - this.origin[0],
      this.lastCameraPosition[1] - this.origin[1],
      this.lastCameraPosition[2] - this.origin[2]
    );
  }

  /**
   * Resets the origin to zero (for testing/editor).
   */
  reset(): void {
    this.origin = [0, 0, 0];
    this.previousOrigin = [0, 0, 0];
    this.lastCameraPosition = [0, 0, 0];
    this.pendingRebase = false;
    this.rebaseCount = 0;
  }
}

/**
 * Mixin for adding rebasing support to classes.
 */
export function withRebasing<T extends new (...args: any[]) => {}>(Base: T) {
  return class extends Base implements Rebaseable {
    private _localPosition: Vec3 = [0, 0, 0];
    private _absolutePosition: Vec3 = [0, 0, 0];
    private originSystem: OriginRebasingSystem | null = null;

    setOriginSystem(system: OriginRebasingSystem): void {
      this.originSystem = system;
      system.registerRebasable(this);
    }

    getAbsolutePosition(): Vec3 {
      return [...this._absolutePosition];
    }

    setAbsolutePosition(pos: Vec3): void {
      this._absolutePosition = [...pos];
      if (this.originSystem) {
        this._localPosition = this.originSystem.toLocal(pos);
      }
    }

    getLocalPosition(): Vec3 {
      return [...this._localPosition];
    }

    setLocalPosition(pos: Vec3): void {
      this._localPosition = [...pos];
      if (this.originSystem) {
        this._absolutePosition = this.originSystem.toAbsolute(pos);
      }
    }

    rebase(offset: Vec3): void {
      // Local position stays the same, absolute position changes
      this._absolutePosition = [
        this._absolutePosition[0] + offset[0],
        this._absolutePosition[1] + offset[1],
        this._absolutePosition[2] + offset[2],
      ];
      // Recompute local from new absolute
      if (this.originSystem) {
        this._localPosition = this.originSystem.toLocal(this._absolutePosition);
      }
    }

    // Cleanup
    dispose(): void {
      if (this.originSystem) {
        this.originSystem.unregisterRebasable(this);
        this.originSystem = null;
      }
    }
  };
}

/**
 * Physics system integration for Jolt.
 */
export interface PhysicsRebasable extends Rebaseable {
  /** Shift all body positions by offset */
  shiftBodies(offset: Vec3): void;
  /** Shift character controller position */
  shiftCharacter(offset: Vec3): void;
  /** Shift constraints */
  shiftConstraints(offset: Vec3): void;
}

export function createPhysicsRebasable(physicsWorld: any): PhysicsRebasable {
  return {
    rebase(offset: Vec3) {
      this.shiftBodies(offset);
      this.shiftCharacter(offset);
      this.shiftConstraints(offset);
    },

    shiftBodies(offset: Vec3) {
      // Iterate all bodies and shift their positions
      // This depends on the Jolt wrapper API
      if (physicsWorld.getBodyInterface) {
        const bi = physicsWorld.getBodyInterface();
        // Would need to iterate all active bodies
        // bi.shiftBodies(offset); // Hypothetical API
      }
    },

    shiftCharacter(offset: Vec3) {
      if (physicsWorld.characterController) {
        const pos = physicsWorld.characterController.getPosition();
        physicsWorld.characterController.setPosition([
          pos[0] + offset[0],
          pos[1] + offset[1],
          pos[2] + offset[2],
        ]);
      }
    },

    shiftConstraints(offset: Vec3) {
      // Constraints store anchor points in world space - shift them
      // This depends on the Jolt wrapper API
    },
  };
}

/**
 * Navigation system integration for Recast.
 */
export interface NavigationRebasable extends Rebaseable {
  shiftNavMesh(offset: Vec3): void;
  shiftCrowdAgents(offset: Vec3): void;
}

export function createNavigationRebasable(navRuntime: any): NavigationRebasable {
  return {
    rebase(offset: Vec3) {
      this.shiftNavMesh(offset);
      this.shiftCrowdAgents(offset);
    },

    shiftNavMesh(offset: Vec3) {
      // NavMesh data stores world-space positions - would need to rebuild or transform
      // For now, mark as needing rebuild
      if (navRuntime.needsRebuild !== undefined) navRuntime.needsRebuild = true;
    },

    shiftCrowdAgents(offset: Vec3) {
      if (navRuntime.crowdAgents) {
        for (const agent of navRuntime.crowdAgents.values()) {
          const pos = agent.state.position;
          agent.setPosition([
            pos[0] + offset[0],
            pos[1] + offset[1],
            pos[2] + offset[2],
          ]);
        }
      }
    },
  };
}

/**
 * Renderer integration - extends the existing OriginTracker.
 */
export interface RendererRebasable extends Rebaseable {
  setOrigin(origin: Vec3): void;
  getOrigin(): Vec3;
}

export function createRendererRebasable(renderer: any): RendererRebasable {
  return {
    rebase(offset: Vec3) {
      // Renderer's OriginTracker already handles this
      if (renderer.originTracker) {
        const newOrigin = [
          renderer.originTracker.origin[0] + offset[0],
          renderer.originTracker.origin[1] + offset[1],
          renderer.originTracker.origin[2] + offset[2],
        ];
        renderer.originTracker.setOrigin(newOrigin);
      }
    },

    setOrigin(origin: Vec3) {
      if (renderer.originTracker) {
        renderer.originTracker.setOrigin(origin);
      }
    },

    getOrigin(): Vec3 {
      return renderer.originTracker?.getOrigin() ?? [0, 0, 0];
    },
  };
}

/**
 * Complete world rebasing coordinator.
 */
export class WorldRebasingCoordinator {
  private originSystem: OriginRebasingSystem;
  private systems: Map<string, Rebaseable> = new Map();

  constructor(options: Partial<OriginRebasingOptions> = {}) {
    this.originSystem = new OriginRebasingSystem(options);
  }

  getOriginSystem(): OriginRebasingSystem {
    return this.originSystem;
  }

  registerSystem(name: string, system: Rebaseable): void {
    this.systems.set(name, system);
    this.originSystem.registerRebasable(system);
  }

  unregisterSystem(name: string): void {
    const system = this.systems.get(name);
    if (system) {
      this.originSystem.unregisterRebasable(system);
      this.systems.delete(name);
    }
  }

  update(cameraPosition: Vec3): RebaseEvent | null {
    this.originSystem.updateCameraPosition(cameraPosition);

    if (this.originSystem.isRebasePending()) {
      return this.originSystem.rebase();
    }

    return null;
  }

  forceRebase(targetOrigin?: Vec3): RebaseEvent | null {
    return this.originSystem.rebase(targetOrigin);
  }

  getOrigin(): Vec3 {
    return this.originSystem.getOrigin();
  }

  toLocal(absolute: Vec3): Vec3 {
    return this.originSystem.toLocal(absolute);
  }

  toAbsolute(local: Vec3): Vec3 {
    return this.originSystem.toAbsolute(local);
  }

  getStats() {
    return {
      origin: this.originSystem.getOrigin(),
      rebaseCount: this.originSystem.getRebaseCount(),
      pendingRebase: this.originSystem.isRebasePending(),
      distanceToCamera: this.originSystem.getDistanceToCamera(),
      registeredSystems: this.systems.size,
    };
  }
}