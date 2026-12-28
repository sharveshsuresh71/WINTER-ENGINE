// Browser adapter for InputState. It turns DOM keyboard and mouse events and Gamepad API state into
// InputState calls, and nothing else: game code still reads actions, not device codes.
//
// Rules:
// - Keys typed into form fields are ignored, so typing in a panel never moves the character.
// - Keys bound to an action are prevented from scrolling the page; other keys are left alone.
// - Losing window focus releases every held key and button, so nothing stays stuck.
// - Mouse-look applies only while the pointer is locked to the canvas (unless lookRequiresLock is false).
// - Gamepad axes inside the dead zone read as zero.
import type { InputState } from "./input.js";

export interface GamepadLike {
  buttons: { pressed: boolean }[];
  axes: number[];
}

export interface BrowserInputOptions {
  /** Where key and mouse events are listened for. Defaults to window. */
  target?: Window | HTMLElement;
  /** The element that takes pointer lock for mouse-look. Clicking it requests the lock. */
  canvas?: HTMLElement;
  /** Radians of look per pixel of mouse movement. */
  mouseSensitivity?: number;
  /** When false, mouse movement applies without a pointer lock. Default true. */
  lookRequiresLock?: boolean;
  /** Stick values with magnitude below this read as zero. */
  deadZone?: number;
  /** Where gamepads come from. Defaults to navigator.getGamepads. */
  getGamepads?: () => (GamepadLike | null)[];
  /** Key codes that the game binds, so their default browser action can be prevented. */
  boundKeys?: string[];
}

const DEFAULT_BOUND_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"];

function isFormField(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function applyDeadZone(v: number, dz: number): number {
  if (!Number.isFinite(v) || Math.abs(v) < dz) return 0;
  // Rescale so the output still reaches +-1 just outside the dead zone.
  return Math.sign(v) * (Math.abs(v) - dz) / (1 - dz);
}

export function attachBrowserInput(state: InputState, opts: BrowserInputOptions = {}) {
  const target: EventTarget = opts.target ?? window;
  const sensitivity = opts.mouseSensitivity ?? 0.0025;
  const lookRequiresLock = opts.lookRequiresLock ?? true;
  const deadZone = opts.deadZone ?? 0.12;
  const boundKeys = new Set(opts.boundKeys ?? DEFAULT_BOUND_KEYS);
  const getGamepads = opts.getGamepads ?? (() => (typeof navigator !== "undefined" && navigator.getGamepads ? [...navigator.getGamepads()] : []) as (GamepadLike | null)[]);
  const canvas = opts.canvas;
  const disposers: Array<() => void> = [];
  const listen = (t: EventTarget, type: string, fn: (e: any) => void, options?: AddEventListenerOptions) => {
    t.addEventListener(type, fn, options);
    disposers.push(() => t.removeEventListener(type, fn, options));
  };

  listen(target, "keydown", (e: KeyboardEvent) => {
    if (isFormField(e.target)) return;
    if (boundKeys.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    state.keyDown(e.code);
  });
  listen(target, "keyup", (e: KeyboardEvent) => {
    if (isFormField(e.target)) return;
    if (boundKeys.has(e.code)) e.preventDefault();
    state.keyUp(e.code);
  });
  // Focus leaves the page: the browser will not send the key-up events, so release everything now.
  listen(target, "blur", () => releaseAll());
  listen(typeof document !== "undefined" ? document : target, "visibilitychange", () => {
    if (typeof document !== "undefined" && document.hidden) releaseAll();
  });

  const lockedToCanvas = () => !!canvas && typeof document !== "undefined" && document.pointerLockElement === canvas;
  if (canvas) {
    listen(canvas, "click", () => {
      if (!lockedToCanvas() && typeof canvas.requestPointerLock === "function") {
        try { canvas.requestPointerLock(); } catch { /* the browser may refuse without a user gesture */ }
      }
    });
  }
  listen(target, "mousemove", (e: MouseEvent) => {
    if (lookRequiresLock && !lockedToCanvas()) return;
    state.addLook(e.movementX * sensitivity, e.movementY * sensitivity);
  });

  function releaseAll(): void {
    state.keys.clear();
    state.buttons.clear();
    state.axes.moveX = 0;
    state.axes.moveY = 0;
  }

  // Reads the first connected gamepad into InputState. Call once per frame, before game logic.
  function pollGamepads(): boolean {
    const pad = getGamepads().find((g): g is GamepadLike => !!g);
    if (!pad) {
      state.setGamepad([], []);
      return false;
    }
    const buttons = pad.buttons.map((b) => b.pressed);
    const axes = pad.axes.map((a) => applyDeadZone(a, deadZone));
    state.setGamepad(buttons, axes);
    return true;
  }

  return {
    pollGamepads,
    lockedToCanvas,
    detach(): void {
      for (const d of disposers.splice(0)) d();
      releaseAll();
    },
  };
}
