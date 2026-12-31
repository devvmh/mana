import type { Container } from 'pixi.js';

export type CameraState = { x: number; y: number; scale: number };

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;
/** Pointer travel (px) before a press counts as a drag rather than a tap. */
const TAP_SLOP = 6;
/** Hold a touch this long (ms) without moving and the drag that follows draws a selection box. */
const HOLD_MS = 400;
const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

type Pt = { x: number; y: number };

/**
 * Pan (drag), zoom (wheel / pinch), tap and hover for a world container.
 * Uses DOM pointer events on the canvas so mouse, pen and touch share one path.
 */
export class Camera {
  /** A press let go without dragging. `button`: 0 left (or any touch), 2 right; middle is ignored. */
  onTap: ((p: Pt, pointerType: string, shift: boolean, button: number) => void) | null = null;
  onHover: ((p: Pt | null) => void) | null = null;
  /**
   * Box select: a drag that `boxing` allows draws a box instead of panning. Called as it's
   * dragged, and with `done` when it's let go. `boxing` says whether a press boxes (`'yes'`),
   * pans (`'no'`), or (touch) boxes only after being held still a moment (`'hold'`).
   */
  onBox: ((a: Pt, b: Pt, done: boolean) => void) | null = null;
  boxing: ((press: { pointerType: string; button: number; shift: boolean }) => 'yes' | 'no' | 'hold') | null =
    null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly world: Container;
  private readonly el: HTMLElement;
  private readonly pointers = new Map<number, Pt>();
  private pinchDistance = 0;
  private downAt: Pt | null = null;
  private dragging = false;
  /** This press draws a selection box rather than panning. */
  private box = false;
  private shift = false;
  private button = 0;

  constructor(world: Container, el: HTMLElement) {
    this.world = world;
    this.el = el;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', () => this.onHover?.(null));
    el.addEventListener('wheel', this.onWheel, { passive: false });
    // Right-drag pans where a left-drag boxes, so no menu on the board.
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private stopHold() {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  get state(): CameraState {
    return { x: this.world.position.x, y: this.world.position.y, scale: this.world.scale.x };
  }

  /** Restore a saved view (e.g. when switching between Overworld and Hell). */
  restore(st: CameraState): void {
    this.world.scale.set(st.scale);
    this.world.position.set(st.x, st.y);
  }

  /** Centre the given world-space box on screen. */
  fit(width: number, height: number, screenW: number, screenH: number, margin = 40): void {
    const scale = clampScale(Math.min((screenW - margin * 2) / width, (screenH - margin * 2) / height));
    this.world.scale.set(scale);
    this.world.position.set(screenW / 2, screenH / 2);
  }

  /** Zoom by `factor`, keeping the world point under (sx, sy) fixed on screen. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const old = this.world.scale.x;
    const next = clampScale(old * factor);
    const wx = (sx - this.world.position.x) / old;
    const wy = (sy - this.world.position.y) / old;
    this.world.scale.set(next);
    this.world.position.set(sx - wx * next, sy - wy * next);
  }

  panBy(dx: number, dy: number): void {
    this.world.position.set(this.world.position.x + dx, this.world.position.y + dy);
  }

  private local(e: PointerEvent | WheelEvent): Pt {
    const rect = this.el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onDown = (e: PointerEvent) => {
    this.el.setPointerCapture(e.pointerId);
    if (e.button === 1) e.preventDefault(); // no autoscroll on a middle-drag
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      this.downAt = p;
      this.dragging = false;
      this.shift = e.shiftKey;
      this.button = e.button;
      const mode = this.onBox
        ? (this.boxing?.({ pointerType: e.pointerType, button: e.button, shift: e.shiftKey }) ?? 'no')
        : 'no';
      this.box = mode === 'yes';
      this.stopHold();
      if (mode === 'hold')
        this.holdTimer = setTimeout(() => {
          this.holdTimer = null;
          if (this.pointers.size !== 1 || this.dragging || !this.downAt) return;
          this.box = true;
          this.onBox?.(this.downAt, this.downAt, false);
          navigator.vibrate?.(15);
        }, HOLD_MS);
    } else {
      this.stopHold();
      this.downAt = null; // multi-touch is never a tap
      this.dragging = true;
      if (this.box) this.onBox?.(p, p, true);
      this.box = false;
    }
    if (this.pointers.size === 2) this.pinchDistance = this.currentPinchDistance();
  };

  private onMove = (e: PointerEvent) => {
    const cur = this.local(e);
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse') this.onHover?.(cur);
      return;
    }
    if (this.pointers.size === 1) {
      if (
        !this.dragging &&
        this.downAt &&
        Math.hypot(cur.x - this.downAt.x, cur.y - this.downAt.y) > TAP_SLOP
      ) {
        this.dragging = true;
        this.stopHold();
        if (this.box) this.onBox?.(this.downAt, cur, false);
        else this.panBy(cur.x - this.downAt.x, cur.y - this.downAt.y);
      } else if (this.dragging && this.box && this.downAt) {
        this.onBox?.(this.downAt, cur, false);
      } else if (this.dragging) {
        this.panBy(cur.x - prev.x, cur.y - prev.y);
      }
      this.pointers.set(e.pointerId, cur);
      return;
    }
    this.pointers.set(e.pointerId, cur);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [Pt, Pt];
      const dist = this.currentPinchDistance();
      if (this.pinchDistance > 0) this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / this.pinchDistance);
      this.panBy((cur.x - prev.x) / 2, (cur.y - prev.y) / 2);
      this.pinchDistance = dist;
    }
  };

  private onUp = (e: PointerEvent) => {
    this.stopHold();
    // A held touch let go without moving: drop the box it started and treat it as a tap.
    if (this.box && !this.dragging && this.downAt) this.onBox?.(this.downAt, this.downAt, true);
    const wasTap = this.pointers.size === 1 && !this.dragging && this.downAt !== null;
    const boxed = this.pointers.size === 1 && this.dragging && this.box && this.downAt !== null;
    const from = this.downAt;
    this.pointers.delete(e.pointerId);
    this.pinchDistance = this.pointers.size === 2 ? this.currentPinchDistance() : 0;
    if (wasTap && this.button !== 1)
      this.onTap?.(this.local(e), e.pointerType, this.shift || e.shiftKey, this.button === 2 ? 2 : 0);
    if (boxed && from) this.onBox?.(from, this.local(e), true);
    if (this.pointers.size === 0) {
      this.downAt = null;
      this.dragging = false;
      this.box = false;
    }
  };

  private onCancel = (e: PointerEvent) => {
    this.stopHold();
    this.pointers.delete(e.pointerId);
    if (this.box && this.downAt) this.onBox?.(this.downAt, this.downAt, true);
    this.box = false;
    this.downAt = null;
    this.dragging = this.pointers.size > 0;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x, y } = this.local(e);
    this.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015));
  };

  private currentPinchDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}
