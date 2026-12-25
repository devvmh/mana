import type { Container } from 'pixi.js';

export type CameraState = { x: number; y: number; scale: number };

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;
const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/**
 * Pan (drag) and zoom (wheel / pinch) for a world container.
 * Uses DOM pointer events on the canvas so mouse, pen and touch share one path.
 */
export class Camera {
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDistance = 0;

  private readonly world: Container;
  private readonly el: HTMLElement;

  constructor(world: Container, el: HTMLElement) {
    this.world = world;
    this.el = el;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
  }

  get state(): CameraState {
    return { x: this.world.position.x, y: this.world.position.y, scale: this.world.scale.x };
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

  private local(e: PointerEvent | WheelEvent) {
    const rect = this.el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onDown = (e: PointerEvent) => {
    this.el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, this.local(e));
    if (this.pointers.size === 2) this.pinchDistance = this.currentPinchDistance();
  };

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = this.local(e);
    if (this.pointers.size === 1) {
      this.panBy(cur.x - prev.x, cur.y - prev.y);
      this.pointers.set(e.pointerId, cur);
      return;
    }
    this.pointers.set(e.pointerId, cur);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = this.currentPinchDistance();
      if (this.pinchDistance > 0) this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / this.pinchDistance);
      // Pan with the midpoint of the two fingers.
      this.panBy((cur.x - prev.x) / 2, (cur.y - prev.y) / 2);
      this.pinchDistance = dist;
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    this.pinchDistance = this.pointers.size === 2 ? this.currentPinchDistance() : 0;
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
