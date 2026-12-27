import { animNow } from '../motion.ts';
import { type OwEvent, type OwState, type OwUnit, unitDef, type Vec } from '@mana/engine';

/**
 * Overworld animation, driven by engine events. The engine is untouched: state jumps straight to the
 * result, and this only decides where and how each piece is *drawn* for a moment afterwards.
 *
 * - moved: walk along the path (a unit's strike waits for its own walk to finish).
 * - attacked: melee lunges at the target; ranged, magic and siege fire a projectile. The target
 *   flashes and shakes on impact; retaliation plays back the other way.
 * - killed (by attack, splash, burn or drowning): a fading ghost where it fell.
 * - trained / called / converted: pop in.
 * Pieces also face the way they last moved or struck.
 */

export type Pose = {
  pos: Vec;
  /** Extra offset for the figure only (lunge, shake). */
  dx: number;
  dy: number;
  scale: number;
  alpha: number;
  /** 0..1 red hit flash. */
  flash: number;
  /** 1 faces right, -1 faces left. */
  facing: 1 | -1;
};

export type Ghost = { unit: OwUnit; t0: number; facing: 1 | -1 };
/**
 * A projectile in flight (then its impact burst). `style` picks the picture (shots.ts);
 * `from`/`to` are already lifted to the shooter's and target's chest height.
 */
export type Shot = {
  from: Vec;
  to: Vec;
  t0: number;
  dur: number;
  kind: string;
  style: ShotStyle;
  color: number;
};

export type ShotStyle =
  | 'arrow'
  | 'harpoon'
  | 'wind'
  | 'fireball'
  | 'water'
  | 'song'
  | 'waterspout'
  | 'boulder'
  | 'thorns'
  | 'lightning'
  | 'holy'
  | 'ember'
  | 'splash';

/** How long an impact burst lasts after a shot lands. */
export const IMPACT = 0.32;

/** Each shooter's projectile; anything unlisted falls back on its attack type. */
const SHOT_STYLES: Record<string, ShotStyle> = {
  'sky-longbow': 'arrow',
  archer: 'arrow',
  'sky-windcaller': 'wind',
  'tide-harpooner': 'harpoon',
  'cin-pyromancer': 'fireball',
  'tide-priest': 'water',
  'tide-siren': 'song',
  'tide-leviathan': 'waterspout',
  catapult: 'boulder',
  'thorn-spitter': 'thorns',
  // Close-range magic: a lunge, plus this burst on the target.
  'thorn-stormcrow': 'lightning',
  'sky-griffon': 'holy',
  gryphon: 'holy',
  'cin-imp': 'ember',
  'tide-sovereign': 'splash',
};
const TYPE_STYLES: Record<string, ShotStyle> = {
  ranged: 'arrow',
  antiair: 'harpoon',
  magic: 'fireball',
  siege: 'boulder',
};
/** Attacks this short are struck in person: a lunge and a burst, no projectile. */
const CLOSE = 20;

type Walk = { path: Vec[]; lens: number[]; total: number; t0: number; dur: number };
type Lunge = { dir: Vec; t0: number; reach: number };

const WALK_SPEED = 420; // world units per second
const WALK_MIN = 0.18;
const WALK_MAX = 0.9;
const LUNGE = 0.32;
const HIT = 0.35;
const DEATH = 0.7;
const SPAWN = 0.35;

const now = animNow;
/** Seconds a "look here" marker pulses before the computer acts. */
export const CUE = 0.55;
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
const clamp01 = (k: number) => Math.max(0, Math.min(1, k));

export const SHOT_COLORS: Record<string, number> = {
  ranged: 0xf3e6c8,
  antiair: 0xbfe8ff,
  magic: 0xd08aff,
  siege: 0x3a3030,
};

export class OwAnimator {
  private walks = new Map<string, Walk>();
  private lunges = new Map<string, Lunge>();
  private hits = new Map<string, number>();
  private spawns = new Map<string, number>();
  private facing = new Map<string, 1 | -1>();
  ghosts: Ghost[] = [];
  shots: Shot[] = [];
  /** "Look here" markers: what the computer is about to do (the actor first, then its goal). */
  cues: { pts: Vec[]; t0: number }[] = [];
  /** Height of a piece's chest above its position (painted figures stand tall); set by the view. */
  chest: (u: OwUnit) => number = () => 0;
  /** Off for prefers-reduced-motion. */
  enabled = !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /** Queue the animations for one batch of events (before → after). */
  feed(events: OwEvent[], before: OwState, after: OwState) {
    if (!this.enabled) return;
    this.lastUnits = [...Object.values(before.units), ...Object.values(after.units)];
    const t = now();
    const ready = new Map<string, number>(); // when each unit is free for its next action
    const at = (id: string) => Math.max(t, ready.get(id) ?? t);
    const pos = (id: string, when: 'start' | 'end' = 'end'): Vec | undefined => {
      const w = this.walks.get(id);
      if (w) return when === 'end' ? w.path[w.path.length - 1] : w.path[0];
      return after.units[id]?.pos ?? before.units[id]?.pos;
    };
    const kill = (id: string, when: number) => {
      const u = before.units[id];
      if (!u || after.units[id]) return;
      const p = pos(id) ?? u.pos;
      this.ghosts.push({ unit: { ...u, pos: p }, t0: when, facing: this.facing.get(id) ?? 1 });
    };
    for (const e of events) {
      if (e.t === 'moved' && e.path.length >= 2) {
        const lens = [0];
        for (let i = 1; i < e.path.length; i++) {
          const a = e.path[i - 1]!;
          const b = e.path[i]!;
          lens.push(lens[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
        }
        const total = lens[lens.length - 1]!;
        if (total < 1) continue;
        const t0 = at(e.unitId);
        const dur = Math.min(WALK_MAX, Math.max(WALK_MIN, total / WALK_SPEED));
        this.walks.set(e.unitId, { path: e.path, lens, total, t0, dur });
        ready.set(e.unitId, t0 + dur);
        const last = e.path[e.path.length - 1]!;
        const prev = e.path[e.path.length - 2]!;
        if (Math.abs(last.x - prev.x) > 1) this.facing.set(e.unitId, last.x > prev.x ? 1 : -1);
      } else if (e.t === 'attacked') {
        const a = pos(e.attackerId);
        const b = pos(e.targetId) ?? after.buildings[e.targetId]?.pos ?? before.buildings[e.targetId]?.pos;
        const attacker = after.units[e.attackerId] ?? before.units[e.attackerId];
        if (!a || !b || !attacker) continue;
        const t0 = at(e.attackerId);
        const impact = this.strike(e.attackerId, attacker, a, b, t0);
        if (before.units[e.targetId]) {
          this.hits.set(e.targetId, impact);
          if (Math.abs(b.x - a.x) > 1) this.facing.set(e.targetId, a.x > b.x ? 1 : -1);
        }
        let done = impact + 0.1;
        if (e.killed) kill(e.targetId, impact);
        else if (e.retaliation > 0) {
          const target = after.units[e.targetId] ?? before.units[e.targetId];
          if (target) {
            const back = this.strike(e.targetId, target, b, a, impact + 0.05);
            this.hits.set(e.attackerId, back);
            if (e.attackerKilled) kill(e.attackerId, back);
            done = back + 0.1;
          }
        }
        ready.set(e.attackerId, done);
        ready.set(e.targetId, done);
      } else if (e.t === 'splashed' || e.t === 'burned') {
        const when = Math.max(t, ...ready.values()) + 0.05;
        this.hits.set(e.unitId, when);
        if (e.killed) kill(e.unitId, when);
      } else if (e.t === 'drowned') {
        kill(e.unitId, at(e.unitId));
      } else if (e.t === 'trained' || e.t === 'called') {
        this.spawns.set(e.unitId, t);
        const u = after.units[e.unitId];
        if (u) this.facing.set(u.id, u.owner === after.playerOrder[0] ? 1 : -1);
      } else if (e.t === 'converted') {
        this.spawns.set(e.targetId, t + 0.2);
      }
    }
  }

  /** Lunge (melee) or projectile (everything else). Returns the impact time. */
  private strike(id: string, u: OwUnit, a: Vec, b: Vec, t0: number): number {
    const d = unitDef(u);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    if (Math.abs(dx) > 1) this.facing.set(id, dx > 0 ? 1 : -1);
    const dir = { x: dx / len, y: dy / len };
    const style = SHOT_STYLES[u.defId] ?? TYPE_STYLES[d.attackType];
    const color = SHOT_COLORS[d.attackType] ?? 0xffffff;
    const chestA = { x: a.x, y: a.y - this.chest(u) };
    const target = this.targetChest(b);
    if (d.attackType === 'melee' || !style || (d.range ?? 0) <= CLOSE) {
      this.lunges.set(id, { dir, t0, reach: Math.min(len * 0.5, d.radius * 0.9) });
      const hit = t0 + LUNGE * 0.5;
      if (style && d.attackType !== 'melee') {
        // Lightning crackles across the gap; the others burst on the target.
        const dur = style === 'lightning' ? 0.18 : 0.01;
        this.shots.push({
          from: style === 'lightning' ? chestA : target,
          to: target,
          t0: hit - dur,
          dur,
          kind: d.attackType,
          style,
          color,
        });
      }
      return hit;
    }
    this.lunges.set(id, { dir, t0, reach: -d.radius * 0.25 }); // a small recoil
    const slow = style === 'boulder' || style === 'waterspout' ? 1.6 : style === 'song' ? 1.3 : 1;
    const dur = Math.min(0.6, (0.12 + len / 1400) * slow);
    this.shots.push({ from: chestA, to: target, t0: t0 + 0.06, dur, kind: d.attackType, style, color });
    return t0 + 0.06 + dur;
  }

  /** Where a shot should land: the chest of whatever stands at `p`, else the point itself. */
  private targetChest(p: Vec): Vec {
    const u = this.lastUnits.find((v) => Math.hypot(v.pos.x - p.x, v.pos.y - p.y) < 1);
    return u ? { x: p.x, y: p.y - this.chest(u) * 0.8 } : p;
  }
  private lastUnits: OwUnit[] = [];

  /** Where and how to draw a unit right now. */
  pose(u: OwUnit, t = now()): Pose {
    const d = unitDef(u);
    let pos = u.pos;
    let dx = 0;
    let dy = 0;
    let scale = 1;
    let flash = 0;
    const w = this.walks.get(u.id);
    if (w) {
      const k = (t - w.t0) / w.dur;
      if (k >= 1) this.walks.delete(u.id);
      else {
        const s = ease(clamp01(k)) * w.total;
        let i = 1;
        while (i < w.lens.length - 1 && w.lens[i]! < s) i++;
        const a = w.path[i - 1]!;
        const b = w.path[i]!;
        const seg = w.lens[i]! - w.lens[i - 1]! || 1;
        const f = (s - w.lens[i - 1]!) / seg;
        pos = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        if (k > 0) dy -= Math.abs(Math.sin(k * Math.PI * 6)) * d.radius * 0.18; // a little hop per step
      }
    }
    const l = this.lunges.get(u.id);
    if (l) {
      const k = (t - l.t0) / LUNGE;
      if (k >= 1) this.lunges.delete(u.id);
      else if (k > 0) {
        const m = Math.sin(Math.PI * k) * l.reach;
        dx += l.dir.x * m;
        dy += l.dir.y * m;
      }
    }
    const h = this.hits.get(u.id);
    if (h !== undefined) {
      const k = (t - h) / HIT;
      if (k >= 1) this.hits.delete(u.id);
      else if (k > 0) {
        flash = 1 - k;
        dx += Math.sin(k * 40) * 3 * (1 - k);
      }
    }
    const sp = this.spawns.get(u.id);
    if (sp !== undefined) {
      const k = (t - sp) / SPAWN;
      if (k >= 1) this.spawns.delete(u.id);
      else scale = k <= 0 ? 0.01 : 0.4 + 0.6 * ease(k) + Math.sin(k * Math.PI) * 0.15;
    }
    const facing = this.facing.get(u.id) ?? 1;
    return { pos, dx, dy, scale, alpha: 1, flash, facing };
  }

  /** Default facing for a side: the first player faces right, the others left. */
  initFacing(s: OwState) {
    for (const u of Object.values(s.units))
      if (!this.facing.has(u.id)) this.facing.set(u.id, u.owner === s.playerOrder[0] ? 1 : -1);
  }

  /** Ghost alpha (fading after the killing blow lands), or null once gone. */
  ghostAlpha(g: Ghost, t = now()): number | null {
    const k = (t - g.t0) / DEATH;
    if (k >= 1) return null;
    return k < 0 ? 1 : 1 - k;
  }

  cue(pts: Vec[]) {
    this.cues.push({ pts, t0: now() });
  }

  /** Is anything mid-animation (so the scene must be redrawn every frame)? */
  busy(t = now()): boolean {
    this.ghosts = this.ghosts.filter((g) => t - g.t0 < DEATH);
    this.shots = this.shots.filter((s) => t - s.t0 < s.dur + IMPACT);
    this.cues = this.cues.filter((c) => t - c.t0 < CUE);
    // Per-unit motions are dropped as the unit is drawn; one that isn't drawn any more (killed,
    // carried aboard, out of sight) would otherwise keep the scene busy for ever, and the
    // computer's turn waiting on it.
    for (const [id, w] of this.walks) if (t - w.t0 >= w.dur) this.walks.delete(id);
    for (const [id, l] of this.lunges) if (t - l.t0 >= LUNGE) this.lunges.delete(id);
    for (const [id, h] of this.hits) if (t - h >= HIT) this.hits.delete(id);
    for (const [id, sp] of this.spawns) if (t - sp >= SPAWN) this.spawns.delete(id);
    return (
      this.walks.size +
        this.lunges.size +
        this.hits.size +
        this.spawns.size +
        this.ghosts.length +
        this.shots.length +
        this.cues.length >
      0
    );
  }

  clear() {
    this.walks.clear();
    this.lunges.clear();
    this.hits.clear();
    this.spawns.clear();
    this.ghosts = [];
    this.shots = [];
    this.cues = [];
  }
}
