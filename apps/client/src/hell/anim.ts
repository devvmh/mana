import { animNow } from '../motion.ts';
import type { HellEvent, HellState, HellUnit, Hex, Point } from '@mana/engine';

/** Seconds per hex walked. */
const STEP = 0.2;
const SPAWN = 0.4;
const STRIKE = 0.45;
const DEATH = 0.45;
/** How long a "look here" marker pulses before the computer acts. */
export const CUE = 0.55;

type Track = { pts: Point[]; t0: number; dur: number };
export type HellFx =
  | { kind: 'strike'; from: Point; at: Point; t0: number; dur: number; color: number }
  | { kind: 'ring'; at: Point; t0: number; dur: number; color: number }
  | { kind: 'text'; at: Point; t0: number; dur: number; text: string }
  | { kind: 'cue'; pts: Point[]; t0: number; dur: number };
export type HellGhost = { unit: HellUnit; t0: number };

const now = animNow;
const RED = 0xff3b2f;
const SIN = 0xc070ff;
const SPAWN_C = 0x7fd58a;

/**
 * Plays a command's events back one at a time (walks along their paths, spawns fading in, strikes,
 * deaths), so a burst of events such as a demon phase reads as a sequence instead of a jump cut.
 * The renderer asks it where each piece is right now.
 */
export class HellAnimator {
  private tracks = new Map<string, Track[]>();
  private appear = new Map<string, number>();
  ghosts: HellGhost[] = [];
  fx: HellFx[] = [];
  private end = 0;

  private readonly px: (h: Hex) => Point;

  constructor(px: (h: Hex) => Point) {
    this.px = px;
  }

  play(events: HellEvent[], before: HellState, after: HellState) {
    const t0 = now();
    this.clear();
    let t = t0;
    const last = new Map<string, Hex>();
    const hexOf = (id: string): Hex | undefined =>
      last.get(id) ??
      before.units[id]?.hex ??
      before.demons.find((d) => d.id === id)?.hex ??
      before.larvae[id]?.hex ??
      after.units[id]?.hex;
    const walk = (id: string, path: Hex[]) => {
      const from = hexOf(id);
      if (!from || path.length === 0) return;
      const dur = STEP * path.length;
      const list = this.tracks.get(id) ?? [];
      list.push({ pts: [from, ...path].map(this.px), t0: t, dur });
      this.tracks.set(id, list);
      last.set(id, path[path.length - 1]!);
      t += dur;
    };
    const deaths = new Map<string, number>();
    for (const e of events) {
      switch (e.t) {
        case 'moved':
          walk(e.unitId, e.path);
          break;
        case 'demonMoved':
          walk(e.demonId, e.path);
          break;
        case 'larvaMoved':
          walk(e.larvaId, e.path);
          break;
        case 'spawned':
        case 'larvaHatched':
        case 'wandererArrived': {
          const id = e.t === 'spawned' ? e.unitId : e.t === 'larvaHatched' ? e.larvaId : e.demonId;
          this.appear.set(id, t);
          const color = e.t === 'spawned' ? SPAWN_C : SIN;
          this.fx.push({ kind: 'ring', at: this.px(e.hex), t0: t, dur: SPAWN + 0.2, color });
          t += SPAWN;
          break;
        }
        case 'attacked': {
          const a = hexOf(e.attackerId);
          const b = hexOf(e.targetId) ?? after.husks[e.targetId]?.hex;
          if (a && b)
            this.fx.push({
              kind: 'strike',
              from: this.px(a),
              at: this.px(b),
              t0: t,
              dur: STRIKE,
              color: RED,
            });
          if (e.killed) deaths.set(e.targetId, t + STRIKE * 0.6);
          t += STRIKE;
          break;
        }
        case 'devoured':
        case 'corrupted':
        case 'larvaAttacked': {
          const id = e.t === 'larvaAttacked' ? e.larvaId : e.demonId;
          const from = hexOf(id);
          const color = e.t === 'corrupted' ? SIN : RED;
          this.fx.push({
            kind: 'strike',
            from: this.px(from ?? e.hex),
            at: this.px(e.hex),
            t0: t,
            dur: STRIKE,
            color,
          });
          if (e.t !== 'larvaAttacked' || e.killed) deaths.set(e.unitId, t + STRIKE * 0.6);
          t += STRIKE;
          break;
        }
        case 'cleansed':
          this.fx.push({ kind: 'ring', at: this.px(e.hex), t0: t, dur: STRIKE, color: SPAWN_C });
          t += STRIKE;
          break;
        case 'offering':
          this.fx.push({ kind: 'ring', at: this.px(e.hex), t0: t, dur: STRIKE + 0.2, color: RED });
          t += STRIKE;
          break;
        case 'harvested':
          this.fx.push({ kind: 'text', at: this.px(e.hex), t0: t, dur: 0.9, text: `+${e.amount}` });
          t += 0.2;
          break;
        case 'gateBattered':
        case 'gateOverrun': {
          const g = after.gates.find((x) => x.id === e.gateId);
          if (g) this.fx.push({ kind: 'ring', at: this.px(g.hex), t0: t, dur: STRIKE, color: RED });
          t += STRIKE;
          break;
        }
        case 'demonPhase':
          if (e.index > 1) t += 0.25;
          break;
        case 'demonPulled':
          this.fx.push({ kind: 'ring', at: this.px(e.hex), t0: t, dur: STRIKE, color: RED });
          t += STRIKE;
          break;
        default:
          break;
      }
    }
    // Units that are gone afterwards linger until the blow that took them lands.
    for (const u of Object.values(before.units)) {
      if (after.units[u.id]) continue;
      const at = last.get(u.id);
      this.ghosts.push({ unit: at ? { ...u, hex: at } : u, t0: deaths.get(u.id) ?? t });
    }
    this.end = Math.max(t, ...this.fx.map((f) => f.t0 + f.dur), ...this.ghosts.map((g) => g.t0 + DEATH));
    if (this.end <= t0) this.end = 0;
  }

  /** Pulse a marker over these hexes: what the computer is about to do. */
  cue(hexes: Hex[]) {
    const t = now();
    this.fx.push({ kind: 'cue', pts: hexes.map(this.px), t0: t, dur: CUE });
    this.end = Math.max(this.end, t + CUE);
  }

  /** Where a piece is drawn right now; `fallback` is its hex in the current state. */
  pos(id: string, fallback: Hex, t = now()): Point {
    const list = this.tracks.get(id);
    if (!list || t >= this.end) return this.px(fallback);
    if (t < list[0]!.t0) return list[0]!.pts[0]!;
    for (let i = list.length - 1; i >= 0; i--) {
      const tr = list[i]!;
      if (t < tr.t0) continue;
      const k = Math.min(1, (t - tr.t0) / tr.dur);
      const f = k * (tr.pts.length - 1);
      const j = Math.min(tr.pts.length - 2, Math.floor(f));
      const a = tr.pts[j]!;
      const b = tr.pts[j + 1]!;
      const s = f - j;
      return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
    }
    return this.px(fallback);
  }

  /** 0–1: pieces that arrive during the playback (spawns, hatchings) fade in on their turn. */
  alpha(id: string, t = now()): number {
    const at = this.appear.get(id);
    if (at === undefined || t >= this.end) return 1;
    return Math.max(0, Math.min(1, (t - at) / SPAWN));
  }

  ghostAlpha(g: HellGhost, t = now()): number | null {
    const k = (t - g.t0) / DEATH;
    if (k >= 1) return null;
    return k < 0 ? 1 : 1 - k;
  }

  busy(t = now()): boolean {
    if (t < this.end) return true;
    if (this.end) this.clear();
    return false;
  }

  clear() {
    this.tracks.clear();
    this.appear.clear();
    this.ghosts = [];
    this.fx = [];
    this.end = 0;
  }
}
