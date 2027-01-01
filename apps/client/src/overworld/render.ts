import { animNow } from '../motion.ts';
import { settings } from '../settings.ts';
import {
  camouflaged,
  hiddenFrom,
  seenBy,
  type OwEvent,
  type OwState,
  burnable,
  dist,
  type OwUnit,
  type PathResult,
  type TerrainPoly,
  type Vec,
  buildingDef,
  BRIDGE_HALF_WIDTH,
  CRUST_HALF_WIDTH,
  BUILDING_DEFS,
  type OwBuilding,
  previewAttack,
  targetOf,
  threatZones,
  unitDef,
  UNIT_DEFS,
  BURN_RADIUS,
  BURN_REACH,
  inForest,
} from '@mana/engine';
import { Container, Graphics, Matrix, Sprite, Text, type Texture } from 'pixi.js';
import { artTexture, isPainted } from '../art.ts';
import { CUE, type OwAnimator } from './anim.ts';
import { drawShot } from './shots.ts';

export const PLAYER_COLORS: Record<string, number> = { p1: 0x8fc8ff, p2: 0xff8a5f, demon: 0xb455ff };
export const PLAYER_NAMES: Record<string, string> = { p1: 'Blue', p2: 'Red', demon: 'Demon' };

const C = {
  ground: 0x3d4a2b,
  groundEdge: 0x2b3520,
  water: 0x2a5f8a,
  waterEdge: 0x5a9ccc,
  forest: 0x26411d,
  tree: 0x1a2f14,
  reach: 0x8fc8ff,
  range: 0xffd76a,
  threat: 0xff3b2f,
  bad: 0xff5a4a,
  good: 0x7fd58a,
};

export type OwRenderUi = {
  selectedId: string | null;
  /** The rest of a multiple selection (ringed like the first). */
  groupIds?: string[];
  /** Hovering open ground with several selected: where each would stand. */
  groupSpots?: Vec[];
  /** A selection box being dragged. */
  selectBox?: { a: Vec; b: Vec } | null;
  selectedBuildingId: string | null;
  /** Placing a building: its def and whether the hovered spot is legal (and where it would snap). */
  /** `queue`: out of reach this turn, but the builder can walk there and build on arrival. */
  ghost: { defId: string; pos: Vec; ok: boolean; queue?: boolean; span?: { a: Vec; b: Vec } } | null;
  /** Placing a new unit: where it may go (a ring round its trainer) and where it would stand. */
  placeUnit?: { center: Vec; reach: number; defId: string; pos: Vec | null; ok: boolean } | null;
  /** Choosing ground to set alight: where the fire would go. */
  scorchAt?: { pos: Vec; ok: boolean } | null;
  /** The active player's queued jobs: where each building will go (or unit will be called up). */
  queuedSites?: { defId: string; pos: Vec; building: boolean }[];
  outline: [Vec, Vec][];
  attackable: string[];
  hoverPath: PathResult | null;
  hoverPoint: Vec | null;
  hoverTargetId: string | null;
  /** An enemy whose details are pinned: ringed, with its attack range. */
  inspectId?: string | null;
  /** How far the inspected enemy could move next turn. */
  inspectOutline?: [Vec, Vec][];
  /** Hovering beyond this turn's reach: the multi-turn route a click would order. */
  hoverOrder?: PathResult | null;
  /** The active player's standing orders, drawn as dashed routes. */
  orders?: { unitId: string; path: Vec[] }[];
  /** Hovering an enemy out of range: where the unit would step to strike it. */
  hoverApproach?: Vec | null;
  showThreats: boolean;
  /** Whose eyes the board is seen through: camouflaged enemies in the woods aren't drawn. */
  viewer?: string | null;
  /** A loaded carrier choosing where to land its rider: the legal spots. */
  unloadSpots?: Vec[];
  lastEvents: OwEvent[];
  movedFrom: Record<string, Vec>;
};

/** Hell's demon ring colour (hell/render.ts COLORS.demonStroke). */
const DEMON_STROKE = 0xff3b2f;

const label = (text: string, size: number, fill: number) => {
  const t = new Text({
    text,
    style: {
      fontFamily: 'system-ui, sans-serif',
      fontSize: size,
      fill,
      fontWeight: 'bold',
      stroke: { color: 0x000000, width: 3 },
    },
    resolution: 2,
  });
  t.anchor.set(0.5);
  return t;
};

/** World units per texel for the terrain fills (a 1024 px texture spans about 330 world units). */
const TERRAIN_SCALE = 0.32;
/** World units per texel for the edge bands. */
const EDGE_SCALE = 0.16;

/** The flame picture's frames (painted terrain), and how fast they flicker. */
const FLAME_FRAMES = ['terrain-flames-0', 'terrain-flames-1', 'terrain-flames-2', 'terrain-flames-3'];
const FLAME_FPS = 7;
/** Burning ground is drawn in cells this size: the ones whose centre can burn. */
const FIRE_CELL = 6;
const burnCellCache = new Map<string, Vec[]>();

/** The top-left corners of the cells inside a fire where the ground can burn (cached per fire). */
function burnCells(s: OwState, f: { id: string; pos: Vec; r: number }): Vec[] {
  const key = `${s.map.id}:${f.id}:${f.pos.x},${f.pos.y},${f.r}`;
  const hit = burnCellCache.get(key);
  if (hit) return hit;
  const out: Vec[] = [];
  const x0 = Math.floor((f.pos.x - f.r) / FIRE_CELL) * FIRE_CELL;
  const y0 = Math.floor((f.pos.y - f.r) / FIRE_CELL) * FIRE_CELL;
  for (let y = y0; y < f.pos.y + f.r; y += FIRE_CELL)
    for (let x = x0; x < f.pos.x + f.r; x += FIRE_CELL) {
      const c = { x: x + FIRE_CELL / 2, y: y + FIRE_CELL / 2 };
      if (dist(c, f.pos) <= f.r && burnable(s.map, c)) out.push({ x, y });
    }
  if (burnCellCache.size > 200) burnCellCache.clear();
  burnCellCache.set(key, out);
  return out;
}

/** A painted figure's height as a share of its frame, by size class (docs/sprites.md). */
export const figureShare = (radius: number) =>
  radius >= 18 ? 0.97 : radius >= 14 ? 0.88 : radius >= 12 ? 0.8 : 0.7;
/** A painted ground figure's frame, in multiples of radius; fliers use PAINTED_AIR. */
export const PAINTED_FRAME = 4.4;
export const PAINTED_AIR = 4.2;
/** Where a painted ground figure's feet sit below its position, in multiples of radius. */
export const FEET = 0.55;
/** Where people aboard a painted boat stand, in its 256 px frame. */
const DECK_Y = 168;
/** An embarked unit's boat is drawn at least this big (a radius, like a galley's). */
const BOAT_RADIUS = 18;

/** A painted building's frame size, in multiples of its footprint radius. */
export const PAINTED_BUILDING = 3.2;

/** Draws the Overworld: terrain, rings and outlines, units and last-action marks. Coordinates are world units. */
export class OwRenderer {
  readonly root = new Container({ label: 'overworld' });
  private readonly terrain = new Graphics({ label: 'terrain' });
  private readonly terrainMask = new Graphics({ label: 'terrain-mask' });
  private readonly overlay = new Graphics({ label: 'overlay' });
  /** Burning ground: an animated flame picture per fire, masked to the ground that can burn. */
  private readonly fires = new Container({ label: 'fires' });
  private fireSprites = new Map<string, { sp: Sprite; mask: Graphics; phase: number; cells: Vec[] }>();
  private readonly bodies = new Graphics({ label: 'bodies' });
  /** Team marks, drawn over everything (accessibility). */
  private readonly marks = new Graphics({ label: 'marks' });
  private readonly texts = new Container({ label: 'texts' });
  /** Unit and building art, pooled: one sprite per drawn piece, reused every frame. */
  private readonly sprites = new Container({ label: 'sprites' });
  private spriteCount = 0;
  /** Idle bob per pooled sprite: its resting y, a phase so pieces don't bob in step, and an amplitude. */
  private bob: { y: number; phase: number; amp: number }[] = [];
  /** Event-driven animation (walks, strikes, hits, deaths). Optional: without it pieces just jump. */
  anim: OwAnimator | null = null;
  private drawnMap = '';

  constructor() {
    this.root.addChild(
      this.terrainMask,
      this.terrain,
      this.fires,
      this.overlay,
      this.bodies,
      this.sprites,
      this.texts,
      this.marks,
    );
  }

  render(s: OwState, ui: OwRenderUi): void {
    if (this.drawnMap !== s.map.id) this.drawTerrain(s);
    this.root.position.set(-s.map.width / 2, -s.map.height / 2);
    this.overlay.clear();
    this.bodies.clear();
    this.marks.clear();
    for (const c of this.texts.removeChildren()) c.destroy();
    this.spriteCount = 0;

    for (const o of ui.orders ?? []) {
      const u = s.units[o.unitId];
      if (!u || o.path.length < 2) continue;
      const color = PLAYER_COLORS[u.owner] ?? 0xffffff;
      this.dashedPath(o.path, color, o.unitId === ui.selectedId ? 0.9 : 0.5);
      this.flag(o.path[o.path.length - 1]!, color);
    }
    if (ui.showThreats) {
      for (const z of threatZones(seenBy(s, ui.viewer ?? null), s.activePlayer))
        this.overlay.circle(z.pos.x, z.pos.y, z.r).fill({ color: C.threat, alpha: 0.05 });
    }
    if (ui.selectBox) {
      const { a, b } = ui.selectBox;
      this.overlay
        .rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
        .fill({ color: 0xffffff, alpha: 0.08 })
        .stroke({ width: 1.5, color: 0xffffff, alpha: 0.8 });
    }
    if (ui.groupSpots?.length) {
      const color = PLAYER_COLORS[s.activePlayer] ?? 0xffffff;
      for (const p of ui.groupSpots)
        this.overlay
          .circle(p.x, p.y, 9)
          .fill({ color, alpha: 0.3 })
          .stroke({ width: 1.5, color: 0xffffff, alpha: 0.7 });
    }
    const many = (ui.groupIds?.length ?? 0) > 0;
    const sel = ui.selectedId && !many ? s.units[ui.selectedId] : undefined;
    if (sel) {
      for (const [a, b] of ui.outline) this.overlay.moveTo(a.x, a.y).lineTo(b.x, b.y);
      this.overlay.stroke({ width: 2.5, color: C.reach, alpha: 0.9 });
      const d = unitDef(sel);
      this.dashedCircle(sel.pos, d.range + d.radius, C.range);
    }
    const insp = ui.inspectId ? s.units[ui.inspectId] : undefined;
    if (insp) {
      const d = unitDef(insp);
      for (const [a, b] of ui.inspectOutline ?? []) this.overlay.moveTo(a.x, a.y).lineTo(b.x, b.y);
      this.overlay.stroke({ width: 2, color: C.threat, alpha: 0.75 });
      this.overlay
        .circle(insp.pos.x, insp.pos.y, d.radius + 5)
        .stroke({ width: 2.5, color: 0xffffff, alpha: 0.9 });
      this.dashedCircle(insp.pos, d.range + d.radius, C.threat);
    } else if (ui.inspectId && s.buildings[ui.inspectId]) {
      const b = s.buildings[ui.inspectId]!;
      this.overlay
        .circle(b.pos.x, b.pos.y, buildingDef(b).radius + 5)
        .stroke({ width: 2.5, color: 0xffffff, alpha: 0.9 });
    }
    if (sel && ui.hoverPath) {
      const pts = ui.hoverPath.path;
      this.overlay.moveTo(pts[0]!.x, pts[0]!.y);
      for (const p of pts.slice(1)) this.overlay.lineTo(p.x, p.y);
      this.overlay.stroke({ width: 3, color: 0xffffff, alpha: 0.85 });
      const end = pts[pts.length - 1]!;
      const d = unitDef(sel);
      this.overlay
        .circle(end.x, end.y, d.radius)
        .fill({ color: PLAYER_COLORS[sel.owner] ?? 0xffffff, alpha: 0.35 });
      this.dashedCircle(end, d.range + d.radius, C.range, 0.35);
      const t = label(`${Math.round(ui.hoverPath.cost)} / ${Math.round(sel.movesLeft)}`, 12, 0xffffff);
      t.position.set(end.x, end.y - d.radius - 12);
      this.texts.addChild(t);
    } else if (sel && ui.hoverOrder) {
      // A standing order a click would set: dashed route, with the number of turns it takes.
      const pts = ui.hoverOrder.path;
      this.dashedPath(pts, 0xffffff, 0.8);
      const end = pts[pts.length - 1]!;
      const d = unitDef(sel);
      this.flag(end, PLAYER_COLORS[sel.owner] ?? 0xffffff);
      const left = Math.max(0, ui.hoverOrder.cost - sel.movesLeft);
      const turns = (sel.movesLeft > 1 ? 1 : 0) + Math.ceil(left / d.move);
      const t = label(`order: ${turns} turn${turns === 1 ? '' : 's'}`, 12, 0xffffff);
      t.position.set(end.x, end.y - d.radius - 14);
      this.texts.addChild(t);
    } else if (sel && ui.hoverPoint && !ui.hoverTargetId) {
      this.overlay
        .circle(ui.hoverPoint.x, ui.hoverPoint.y, unitDef(sel).radius)
        .stroke({ width: 2, color: C.bad, alpha: 0.7 });
    }

    this.drawFx(s, ui);
    this.drawFires(s);
    for (const r of s.map.rifts) this.drawRift(r);
    // Thornwild: claimed rift sites (owner ring) and Rites (a brighter, double ring).
    for (const c of s.claims ?? []) {
      const color = PLAYER_COLORS[c.owner] ?? 0xffffff;
      this.overlay.circle(c.pos.x, c.pos.y, 26).stroke({ width: 3, color, alpha: 0.85 });
    }
    for (const r of s.rites ?? []) {
      const color = PLAYER_COLORS[r.owner] ?? 0xffffff;
      this.overlay
        .circle(r.pos.x, r.pos.y, 34)
        .fill({ color: 0x7fd58a, alpha: 0.12 })
        .stroke({ width: 3, color: 0x7fd58a, alpha: 0.9 });
      this.overlay.circle(r.pos.x, r.pos.y, 42).stroke({ width: 2, color, alpha: 0.8 });
    }
    for (const b of Object.values(s.buildings)) this.drawBuilding(s, b, ui);
    for (const p of ui.unloadSpots ?? []) {
      this.overlay
        .circle(p.x, p.y, 9)
        .fill({ color: C.good, alpha: 0.35 })
        .stroke({ width: 2, color: C.good });
    }
    for (const q of ui.queuedSites ?? []) {
      // A queued job: a dashed gold ring where the building will go (or the unit will be called).
      const r = q.building ? (BUILDING_DEFS[q.defId]?.radius ?? 16) : 12;
      const n = Math.max(10, Math.round(r / 2.5));
      for (let i = 0; i < n; i += 1) {
        const a0 = (i / n) * Math.PI * 2;
        const a1 = a0 + (Math.PI / n) * 1.1;
        this.overlay
          .moveTo(q.pos.x + Math.cos(a0) * r, q.pos.y + Math.sin(a0) * r)
          .arc(q.pos.x, q.pos.y, r, a0, a1)
          .stroke({ width: 2, color: C.range, alpha: 0.85 });
      }
      this.overlay.circle(q.pos.x, q.pos.y, r).fill({ color: C.range, alpha: 0.1 });
    }
    if (ui.ghost) {
      const d = BUILDING_DEFS[ui.ghost.defId];
      const color = ui.ghost.ok ? C.good : ui.ghost.queue ? C.range : C.bad;
      if (d && ui.ghost.span) {
        this.deck(this.overlay, ui.ghost.span, color, 0.35);
      } else if (d) {
        this.overlay
          .circle(ui.ghost.pos.x, ui.ghost.pos.y, d.radius)
          .fill({ color, alpha: 0.3 })
          .stroke({ width: 2, color });
      }
    }
    if (ui.scorchAt) {
      const color = ui.scorchAt.ok ? C.bad : 0x777777;
      this.overlay
        .circle(ui.scorchAt.pos.x, ui.scorchAt.pos.y, BURN_RADIUS)
        .fill({ color, alpha: 0.25 })
        .stroke({ width: 2, color });
      // Fire is unruly: this is as far as it might reach. Keep your own units outside it.
      this.dashedCircle(ui.scorchAt.pos, BURN_REACH, color);
    }
    if (ui.placeUnit) {
      const pu = ui.placeUnit;
      this.dashedCircle(pu.center, pu.reach, C.good);
      const d = UNIT_DEFS[pu.defId];
      if (d && pu.pos) {
        const color = pu.ok ? C.good : C.bad;
        this.overlay
          .circle(pu.pos.x, pu.pos.y, d.radius)
          .fill({ color, alpha: 0.35 })
          .stroke({ width: 2, color });
      }
    }
    for (const u of Object.values(s.units).sort((a, b) => Number(unitDef(a).air) - Number(unitDef(b).air))) {
      if (hiddenFrom(s, u, ui.viewer ?? null)) continue;
      this.drawUnit(s, u, ui);
    }
    if (this.anim) this.drawAnimFx();
    for (let i = this.spriteCount; i < this.sprites.children.length; i++)
      this.sprites.children[i]!.visible = false;
    const approach = ui.hoverApproach;
    if (sel && ui.hoverTargetId && (approach || ui.attackable.includes(ui.hoverTargetId))) {
      const target = targetOf(s, ui.hoverTargetId);
      // Preview from where the unit would strike (after stepping in, if it has to).
      const mover = approach ? { ...sel, pos: approach, movedThisTurn: true } : sel;
      const from = approach ? { ...s, units: { ...s.units, [sel.id]: mover } } : s;
      const p = previewAttack(from, mover, ui.hoverTargetId);
      if (target && p) {
        const t = label(
          `−${p.damage}${p.kills ? ' ✝' : ''}${p.splash ? ` +${p.splash} splash` : ''}${p.retaliation ? `   ↩ −${p.retaliation}${p.attackerDies ? ' ✝' : ''}` : ''}`,
          14,
          p.attackerDies ? C.bad : 0xffffff,
        );
        t.position.set(target.pos.x, target.pos.y - target.radius - 22);
        this.texts.addChild(t);
      }
    }
  }

  /** Place the next pooled sprite (centred, square). */
  /** A risen demon, drawn like Hell's residents: the painted figure on a dark base, or a dark disc with burning eyes. */
  private drawDemon(
    u: OwUnit,
    x: number,
    y: number,
    r: number,
    pose: ReturnType<OwAnimator['pose']> | undefined,
  ) {
    const g = this.bodies;
    const stroke = u.pact ? 0xffb347 : DEMON_STROKE;
    const tex = artTexture('hell-demon-resident');
    if (tex) {
      g.ellipse(x, y + r * 0.35, r * 0.85, r * 0.36)
        .fill({ color: 0x000000, alpha: 0.6 })
        .stroke({ width: 3, color: stroke });
      this.sprite(
        tex,
        x + (pose?.dx ?? 0),
        y + r * 0.35 + r * 0.36 + (pose?.dy ?? 0),
        r * 2.9 * (pose?.scale ?? 1),
        1,
        {
          flip: pose?.facing === -1,
          flash: pose?.flash ?? 0,
          bob: r * 0.03,
          seed: u.id,
          anchorY: 7 / 8,
        },
      );
      return;
    }
    g.circle(x, y, r).fill({ color: 0x000000 }).stroke({ width: 3, color: stroke });
    g.circle(x - r * 0.3, y - r * 0.16, r * 0.12).fill({ color: stroke });
    g.circle(x + r * 0.3, y - r * 0.16, r * 0.12).fill({ color: stroke });
  }

  private sprite(
    tex: Texture,
    x: number,
    y: number,
    size: number,
    alpha = 1,
    opts: { flip?: boolean; flash?: number; bob?: number; seed?: string; anchorY?: number } = {},
  ) {
    let sp = this.sprites.children[this.spriteCount] as Sprite | undefined;
    if (!sp) {
      sp = new Sprite();
      sp.anchor.set(0.5);
      this.sprites.addChild(sp);
    }
    let phase = 0;
    for (const c of opts.seed ?? '') phase = (phase * 31 + c.charCodeAt(0)) % 628;
    this.bob[this.spriteCount] = { y, phase: phase / 100, amp: opts.bob ?? 0 };
    this.spriteCount++;
    sp.texture = tex;
    sp.anchor.set(0.5, opts.anchorY ?? 0.5);
    sp.visible = true;
    sp.alpha = alpha;
    sp.position.set(x, y);
    sp.width = size;
    sp.height = size;
    if (opts.flip) sp.scale.x = -Math.abs(sp.scale.x);
    const f = Math.max(0, Math.min(1, opts.flash ?? 0));
    const gb = Math.round(255 - 165 * f);
    sp.tint = (255 << 16) | (gb << 8) | gb;
  }

  /**
   * Fires: the flame picture, shown only where the ground can burn (land off the shore's sand; not
   * water or bridge decks: the engine's rule). Without art, an orange wash over the same ground.
   */
  private drawFires(s: OwState) {
    const frames = FLAME_FRAMES.map((id) => artTexture(id));
    const live = new Set<string>();
    for (const f of s.burns ?? []) {
      const cells = burnCells(s, f);
      const alpha = Math.min(1, 0.6 + 0.2 * f.turnsLeft);
      this.fireBadge(f, cells);
      if (!frames[0]) {
        for (const c of cells) this.overlay.rect(c.x, c.y, FIRE_CELL, FIRE_CELL);
        this.overlay.fill({ color: 0xff6a1a, alpha: 0.2 + 0.08 * f.turnsLeft });
        continue;
      }
      live.add(f.id);
      let fire = this.fireSprites.get(f.id);
      if (!fire) {
        const mask = new Graphics();
        const sp = new Sprite(frames[0]);
        sp.anchor.set(0.5);
        sp.mask = mask;
        this.fires.addChild(mask, sp);
        let phase = 0;
        for (const ch of f.id) phase = (phase * 31 + ch.charCodeAt(0)) % 997;
        fire = { sp, mask, phase, cells: [] };
        this.fireSprites.set(f.id, fire);
      }
      // The mask covers the burnable ground (drawn once per fire).
      if (fire.cells !== cells) {
        fire.cells = cells;
        fire.mask.clear();
        for (const c of cells) fire.mask.rect(c.x, c.y, FIRE_CELL, FIRE_CELL);
        fire.mask.fill(0xffffff);
      }
      // The picture's flames fill ~94% of its frame: size it so they cover the zone.
      fire.sp.position.set(f.pos.x, f.pos.y);
      fire.sp.width = fire.sp.height = (f.r * 2) / 0.94;
      fire.sp.alpha = alpha;
    }
    for (const [id, fire] of this.fireSprites) {
      if (live.has(id)) continue;
      fire.sp.destroy();
      fire.mask.destroy();
      this.fireSprites.delete(id);
    }
  }

  /**
   * How many of its owner's turns a fire has left (it goes out at the start of their turn when this
   * reaches 0): a small badge in the middle of the ground that's actually burning.
   */
  private fireBadge(f: { turnsLeft: number }, cells: Vec[]) {
    if (cells.length === 0) return;
    const x = cells.reduce((t, c) => t + c.x, 0) / cells.length + FIRE_CELL / 2;
    const y = cells.reduce((t, c) => t + c.y, 0) / cells.length + FIRE_CELL / 2;
    this.marks.circle(x, y, 9).fill({ color: 0x231c19, alpha: 0.85 }).stroke({ width: 2, color: 0xffa040 });
    const t = label(String(f.turnsLeft), 12, 0xffd27a);
    t.position.set(x, y);
    this.texts.addChild(t);
  }

  /** Per-frame idle bob: only moves sprites, no redraw. */
  idle(t: number) {
    // Flames flicker through their four frames, each fire out of step with the others.
    if (this.fireSprites.size) {
      const frames = FLAME_FRAMES.map((id) => artTexture(id));
      for (const fire of this.fireSprites.values()) {
        const tex = frames[Math.floor(t * FLAME_FPS + fire.phase) % frames.length];
        if (tex) fire.sp.texture = tex;
      }
    }
    for (let i = 0; i < this.spriteCount; i++) {
      const b = this.bob[i];
      const sp = this.sprites.children[i];
      if (!b || !sp || b.amp === 0) continue;
      sp.y = b.y + Math.sin(t * 2.2 + b.phase) * b.amp;
    }
  }

  /** Fallen units fading out, and projectiles in flight. */
  private drawAnimFx() {
    const anim = this.anim!;
    const t = animNow();
    for (const g of anim.ghosts) {
      const a = anim.ghostAlpha(g, t);
      if (a === null) continue;
      const d = unitDef(g.unit);
      const { x, y } = g.unit.pos;
      const color = PLAYER_COLORS[g.unit.owner] ?? 0xffffff;
      this.bodies
        .circle(x, y, d.radius)
        .fill({ color: 0x231c19, alpha: 0.6 * a })
        .stroke({ width: 2, color, alpha: a });
      const tex = artTexture(g.unit.defId);
      if (tex)
        this.sprite(tex, x, y + (1 - a) * d.radius * 0.5, d.radius * 1.9 * (0.7 + 0.3 * a), a, {
          flip: g.facing === -1,
          flash: a * 0.8,
        });
    }
    for (const sh of anim.shots) drawShot(this.overlay, sh, t);
    for (const c of anim.cues) {
      const k = Math.min(1, (t - c.t0) / CUE);
      const pulse = 0.5 + 0.5 * Math.sin(k * Math.PI * 3);
      const [a, ...rest] = c.pts;
      if (!a) continue;
      for (const b of rest) {
        this.dashedPath([a, b], 0xffd76a, 0.85);
        this.overlay.circle(b.x, b.y, 14).stroke({ width: 2.5, color: 0xffd76a, alpha: 0.85 });
      }
      this.overlay.circle(a.x, a.y, 26 + 8 * pulse).stroke({ width: 4, color: 0xffd76a, alpha: 0.95 });
    }
  }

  /** A dashed polyline (Pixi has no native dashes). */
  private dashedPath(pts: Vec[], color: number, alpha: number) {
    const g = this.overlay;
    const dash = 10;
    const gapLen = 7;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      for (let t = 0; t < len; t += dash + gapLen) {
        const t2 = Math.min(len, t + dash);
        g.moveTo(a.x + ((b.x - a.x) * t) / len, a.y + ((b.y - a.y) * t) / len).lineTo(
          a.x + ((b.x - a.x) * t2) / len,
          a.y + ((b.y - a.y) * t2) / len,
        );
      }
    }
    g.stroke({ width: 2.5, color, alpha });
  }

  /** A small flag marking where a standing order ends. */
  private flag(p: Vec, color: number) {
    const g = this.overlay;
    g.moveTo(p.x, p.y)
      .lineTo(p.x, p.y - 22)
      .stroke({ width: 2, color: 0x000000, alpha: 0.8 });
    g.poly([p.x, p.y - 22, p.x + 13, p.y - 17, p.x, p.y - 12])
      .fill({ color })
      .stroke({ width: 1, color: 0x000000 });
  }

  private drawRift(p: Vec) {
    const g = this.overlay;
    g.circle(p.x, p.y, 22)
      .fill({ color: 0x8a3cff, alpha: 0.18 })
      .stroke({ width: 2, color: 0xc070ff, alpha: 0.8 });
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      g.moveTo(p.x + 6 * Math.cos(a), p.y + 6 * Math.sin(a))
        .arc(p.x, p.y, 14, a, a + 1.6)
        .stroke({ width: 2, color: 0xd9a0ff, alpha: 0.8 });
    }
  }

  /**
   * "Team marks" (Settings): a badge whose shape, not just colour, says whose piece it is.
   * Blue: a circle. Red: a square. Demons: a triangle.
   */
  private teamMark(x: number, y: number, owner: string) {
    if (!settings().teamMarks) return;
    const g = this.marks;
    const color = PLAYER_COLORS[owner] ?? 0xffffff;
    const r = 6;
    if (owner === 'p1') g.circle(x, y, r);
    else if (owner === 'p2') g.rect(x - r, y - r, r * 2, r * 2);
    else g.poly([x, y - r - 1, x + r + 1, y + r, x - r - 1, y + r]);
    g.fill({ color }).stroke({ width: 2, color: 0x000000 });
  }

  private drawBuilding(s: OwState, b: OwBuilding, ui: OwRenderUi) {
    const g = this.bodies;
    const d = buildingDef(b);
    const color = PLAYER_COLORS[b.owner] ?? 0xffffff;
    const r = d.radius;
    const { x, y } = b.pos;
    const building = b.remaining > 0;
    if (!b.span) this.teamMark(x + r * 0.8, y - r * 0.8, b.owner);
    if (b.span && d.role === 'crust') {
      this.crust(g, b, ui);
      return;
    }
    if (b.span) {
      // Bridges: a plank deck from bank to bank, owner-coloured rails.
      if (b.id === ui.selectedBuildingId) this.deck(g, b.span, 0xffffff, 0, 6);
      if (ui.attackable.includes(b.id)) this.deck(g, b.span, C.bad, 0, 6);
      const deckTex = artTexture(b.defId);
      if (deckTex) this.paintedDeck(g, b.span, deckTex, building ? 0.5 : 1, color);
      else this.deck(g, b.span, building ? 0x6b5a45 : 0x8a6a45, building ? 0.45 : 1, 0, color);
      const w = 30;
      g.rect(x - w / 2, y - 6, w, 4).fill({ color: 0x000000, alpha: 0.6 });
      g.rect(x - w / 2, y - 6, (w * Math.max(0, b.hp)) / d.hp, 4).fill({
        color: b.hp / d.hp > 0.5 ? C.good : C.bad,
      });
      if (building) {
        const t = label(`${b.remaining}`, 12, 0xdddddd);
        t.position.set(x, y + 8);
        this.texts.addChild(t);
      }
      return;
    }
    if (b.id === ui.selectedBuildingId) g.circle(x, y, r + 6).stroke({ width: 3, color: 0xffffff });
    if (ui.attackable.includes(b.id)) g.circle(x, y, r + 6).stroke({ width: 3, color: C.bad });
    const tex = artTexture(b.defId);
    if (tex && isPainted(b.defId)) {
      // Painted buildings stand on an owner-coloured footprint and rise above it.
      if (d.anchor && !building) g.circle(x, y, r + 10).stroke({ width: 2, color: 0xff5a2a, alpha: 0.7 });
      g.ellipse(x, y + r * 0.3, r * 1.1, r * 0.62)
        .fill({ color: 0x000000, alpha: 0.35 })
        .stroke({ width: 3, color, alpha: building ? 0.5 : 0.9 });
      const size = r * PAINTED_BUILDING;
      this.sprite(tex, x, y + r * 0.6, size, building ? 0.45 : 1, { anchorY: 1 });
      if (building) {
        const t = label(`${b.remaining}`, Math.max(14, r * 0.7), 0xffffff);
        t.position.set(x, y - r * 0.4);
        this.texts.addChild(t);
      }
      const top = y + r * 0.6 - size * 0.97 - 8;
      const w = r * 2;
      g.rect(x - r, top, w, 4).fill({ color: 0x000000, alpha: 0.6 });
      g.rect(x - r, top, (w * Math.max(0, b.hp)) / d.hp, 4).fill({
        color: b.hp / d.hp > 0.5 ? C.good : C.bad,
      });
      return;
    }
    g.roundRect(x - r, y - r, r * 2, r * 2, r * 0.3)
      .fill({ color: tex ? 0x231c19 : building ? 0x2a2a2a : 0x3a3530, alpha: building ? 0.6 : tex ? 0.9 : 1 })
      .stroke({ width: 4, color, alpha: building ? 0.5 : 1 });
    if (d.anchor && !building) g.circle(x, y, r + 10).stroke({ width: 2, color: 0xff5a2a, alpha: 0.7 });
    if (tex) {
      this.sprite(tex, x, y, r * 1.9, building ? 0.4 : 1);
      if (building) {
        const t = label(`${b.remaining}`, Math.max(12, r * 0.7), 0xffffff);
        t.position.set(x, y);
        this.texts.addChild(t);
      }
    } else {
      const t = label(
        building ? `${d.glyph} ${b.remaining}` : d.glyph,
        Math.max(12, r * 0.7),
        building ? 0xaaaaaa : color,
      );
      t.position.set(x, y);
      this.texts.addChild(t);
    }
    const w = r * 2;
    g.rect(x - r, y - r - 9, w, 4).fill({ color: 0x000000, alpha: 0.6 });
    g.rect(x - r, y - r - 9, (w * Math.max(0, b.hp)) / d.hp, 4).fill({
      color: b.hp / d.hp > 0.5 ? C.good : C.bad,
    });
  }

  /**
   * A painted bridge deck: the faction's texture laid across the deck's width (rails on both
   * edges) and repeated along its length, with a thin owner-coloured edge.
   */
  private paintedDeck(
    g: Graphics,
    span: { a: Vec; b: Vec },
    tex: Texture,
    alpha: number,
    rail: number | undefined,
    hw = BRIDGE_HALF_WIDTH,
  ) {
    const dx = span.b.x - span.a.x;
    const dy = span.b.y - span.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const t = { x: dx / len, y: dy / len };
    const n = { x: -t.y, y: t.x };
    const k = (hw * 2) / tex.width;
    const corner = { x: span.a.x - n.x * hw, y: span.a.y - n.y * hw };
    // Texture space -> world: u (texture x) runs across the deck, v (texture y) along it.
    const m = new Matrix(n.x * k, n.y * k, t.x * k, t.y * k, corner.x, corner.y);
    const pts = [
      span.a.x + n.x * hw,
      span.a.y + n.y * hw,
      span.b.x + n.x * hw,
      span.b.y + n.y * hw,
      span.b.x - n.x * hw,
      span.b.y - n.y * hw,
      span.a.x - n.x * hw,
      span.a.y - n.y * hw,
    ];
    g.poly(pts).fill({ texture: tex, textureSpace: 'global', matrix: m, alpha });
    if (rail !== undefined) g.stroke({ width: 2, color: rail, alpha: 0.8 });
  }

  /** A lava crust over the water: painted in three cooling stages, or drawn as rock and embers without art. */
  private crust(g: Graphics, b: OwBuilding, ui: OwRenderUi) {
    const { a, b: e } = b.span!;
    const hw = CRUST_HALF_WIDTH;
    const life = Math.max(0, Math.min(1, (b.expires ?? 3) / 3));
    if (b.id === ui.selectedBuildingId || ui.attackable.includes(b.id))
      g.moveTo(a.x, a.y)
        .lineTo(e.x, e.y)
        .stroke({ width: hw * 2 + 8, color: ui.attackable.includes(b.id) ? C.bad : 0xffffff, cap: 'round' });
    // Painted: cin-crust-1 on the turn it's laid, -2 the next, -3 the last. Each piece runs a
    // little past its ends so the pieces of a winding wake overlap instead of leaving gaps.
    const stage = Math.max(1, Math.min(3, 4 - (b.expires ?? 3)));
    const tex = artTexture(`cin-crust-${stage}`);
    const dx = e.x - a.x;
    const dy = e.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    if (tex) {
      const over = hw * 0.4;
      const ux = (dx / len) * over;
      const uy = (dy / len) * over;
      this.paintedDeck(
        g,
        { a: { x: a.x - ux, y: a.y - uy }, b: { x: e.x + ux, y: e.y + uy } },
        tex,
        1,
        undefined,
        hw,
      );
    } else {
      g.moveTo(a.x, a.y)
        .lineTo(e.x, e.y)
        .stroke({ width: hw * 2, color: 0x2a211e, alpha: 0.55 + 0.4 * life, cap: 'round' });
      g.moveTo(a.x, a.y)
        .lineTo(e.x, e.y)
        .stroke({ width: hw * 1.2, color: 0x3d2f2a, alpha: 0.9, cap: 'round' });
      // Cracks: a zigzag of embers along the middle, dimmer as it cools.
      const nx = -dy / len;
      const ny = dx / len;
      const n = Math.max(2, Math.round(len / 10));
      g.moveTo(a.x, a.y);
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const off = (i % 2 ? 1 : -1) * hw * 0.35;
        g.lineTo(a.x + dx * t + nx * off, a.y + dy * t + ny * off);
      }
      g.stroke({ width: 2, color: 0xff7a2a, alpha: 0.35 + 0.6 * life });
    }
    const d = buildingDef(b);
    if (b.hp < d.hp) {
      const { x, y } = b.pos;
      g.rect(x - 10, y - 3, 20, 3).fill({ color: 0x000000, alpha: 0.6 });
      g.rect(x - 10, y - 3, (20 * Math.max(0, b.hp)) / d.hp, 3).fill({ color: C.bad });
    }
  }

  /** A bridge deck as a rotated rectangle. `grow` widens it for selection outlines. */
  private deck(g: Graphics, span: { a: Vec; b: Vec }, fill: number, alpha: number, grow = 0, rail?: number) {
    const dx = span.b.x - span.a.x;
    const dy = span.b.y - span.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const hw = BRIDGE_HALF_WIDTH + grow;
    const nx = (-dy / len) * hw;
    const ny = (dx / len) * hw;
    const pts = [
      span.a.x + nx,
      span.a.y + ny,
      span.b.x + nx,
      span.b.y + ny,
      span.b.x - nx,
      span.b.y - ny,
      span.a.x - nx,
      span.a.y - ny,
    ];
    if (grow > 0) {
      g.poly(pts).stroke({ width: 3, color: fill });
      return;
    }
    g.poly(pts)
      .fill({ color: fill, alpha })
      .stroke({ width: 3, color: rail ?? fill, alpha: Math.max(alpha, 0.6) });
    // Planks.
    const n = Math.floor(len / 12);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const cx = span.a.x + dx * t;
      const cy = span.a.y + dy * t;
      g.moveTo(cx + nx * 0.85, cy + ny * 0.85)
        .lineTo(cx - nx * 0.85, cy - ny * 0.85)
        .stroke({ width: 1, color: 0x000000, alpha: 0.25 * Math.max(alpha, 0.4) });
    }
  }

  private dashedCircle(c: Vec, r: number, color: number, alpha = 0.8) {
    const n = Math.max(24, Math.round(r / 8));
    for (let i = 0; i < n; i += 2) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      this.overlay.moveTo(c.x + r * Math.cos(a0), c.y + r * Math.sin(a0)).arc(c.x, c.y, r, a0, a1);
    }
    this.overlay.stroke({ width: 2, color, alpha });
  }

  private drawTerrain(s: OwState) {
    const g = this.terrain;
    g.clear();
    if (this.drawPaintedTerrain(s)) {
      this.drawnMap = s.map.id;
      return;
    }
    g.rect(0, 0, s.map.width, s.map.height)
      .fill({ color: C.ground })
      .stroke({ width: 6, color: C.groundEdge });
    const flat = (pts: Vec[]) => pts.flatMap((p) => [p.x, p.y]);
    // In the map's own order: later polygons paint over earlier ones (a lake in a clearing, a wood on an island).
    for (const t of s.map.terrain) {
      if (t.kind === 'land' || t.kind === 'clearing') g.poly(flat(t.points)).fill({ color: C.ground });
      else if (t.kind === 'water')
        g.poly(flat(t.points)).fill({ color: C.water }).stroke({ width: 3, color: C.waterEdge, alpha: 0.6 });
      else if (t.kind === 'forest') {
        g.poly(flat(t.points)).fill({ color: C.forest }).stroke({ width: 2, color: C.tree });
        const xs = t.points.map((p) => p.x);
        const ys = t.points.map((p) => p.y);
        for (let x = Math.min(...xs) + 15; x < Math.max(...xs); x += 34) {
          for (let y = Math.min(...ys) + 15; y < Math.max(...ys); y += 30) {
            const jx = x + ((y * 7) % 13) - 6;
            if (inForest(s.map, { x: jx, y })) g.circle(jx, y, 6).fill({ color: C.tree });
          }
        }
      }
    }
    this.drawnMap = s.map.id;
  }

  /**
   * Painted terrain: seamless fills for ground, water and forest, then a soft edge band
   * laid along every polygon edge (shore, forest fringe, rubble). Edges shared by two polygons
   * of the same kind, or on the map border, get no band. False when the textures are missing.
   */
  private drawPaintedTerrain(s: OwState): boolean {
    const tex = (n: string) => artTexture(`terrain-${n}`);
    const ground = tex('ground');
    if (!ground) return false;
    const g = this.terrain;
    const fill = (t: Texture, scale: number) => ({
      texture: t,
      textureSpace: 'global' as const,
      matrix: new Matrix().scale(scale, scale),
    });
    const flat = (pts: Vec[]) => pts.flatMap((p) => [p.x, p.y]);
    g.rect(0, 0, s.map.width, s.map.height).fill(fill(ground, TERRAIN_SCALE));
    // In the map's own order: later polygons paint over earlier ones (a lake in a clearing, a wood
    // on an island).
    const polys = s.map.terrain;
    // A hole's edge wears the band of what it's cut from, facing out of the hole.
    const bandKind = (k: TerrainPoly['kind']) => (k === 'land' ? 'water' : k === 'clearing' ? 'forest' : k);
    const hole = (k: TerrainPoly['kind']) => k === 'land' || k === 'clearing';
    for (const t of polys) {
      const body = hole(t.kind) ? ground : tex(t.kind);
      if (body) g.poly(flat(t.points)).fill(fill(body, TERRAIN_SCALE));
      else
        g.poly(flat(t.points)).fill({
          color: t.kind === 'water' ? C.water : C.forest,
        });
    }
    const inMap = (p: Vec) => p.x > 1 && p.y > 1 && p.x < s.map.width - 1 && p.y < s.map.height - 1;
    for (const t of polys) {
      const band = tex(`edge-${bandKind(t.kind)}`);
      if (!band) continue;
      const k = EDGE_SCALE;
      const half = (band.height * k) / 2;
      const n = t.points.length;
      for (let i = 0; i < n; i++) {
        const a = t.points[i]!;
        const b = t.points[(i + 1) % n]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 1) continue;
        const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        let inward = { x: -dir.y, y: dir.x };
        if (!pointIn({ x: mid.x + inward.x * 2, y: mid.y + inward.y * 2 }, t.points) !== hole(t.kind))
          inward = { x: dir.y, y: -dir.x };
        const out = { x: mid.x - inward.x * 4, y: mid.y - inward.y * 4 };
        if (!inMap(out)) continue;
        if (s.map.terrain.some((o) => o !== t && o.kind === t.kind && pointIn(out, o.points))) continue;
        // Extend each quad a little past its ends so neighbouring bands overlap at the corners.
        const ext = Math.min(half * 0.6, len * 0.25);
        const a2 = { x: a.x - dir.x * ext, y: a.y - dir.y * ext };
        const b2 = { x: b.x + dir.x * ext, y: b.y + dir.y * ext };
        // Texture space -> world: u runs along the edge, v across it, the band's midline on the edge.
        const m = new Matrix(
          dir.x * k,
          dir.y * k,
          inward.x * k,
          inward.y * k,
          a.x - inward.x * half,
          a.y - inward.y * half,
        );
        g.poly([
          a2.x - inward.x * half,
          a2.y - inward.y * half,
          b2.x - inward.x * half,
          b2.y - inward.y * half,
          b2.x + inward.x * half,
          b2.y + inward.y * half,
          a2.x + inward.x * half,
          a2.y + inward.y * half,
        ]).fill({ texture: band, textureSpace: 'global', matrix: m });
      }
    }
    // Bands near the border would spill past it: clip the whole layer to the map.
    this.terrainMask.clear().rect(0, 0, s.map.width, s.map.height).fill({ color: 0xffffff });
    this.terrain.mask = this.terrainMask;
    return true;
  }

  private drawUnit(s: OwState, u: OwUnit, ui: OwRenderUi) {
    const g = this.bodies;
    const d = unitDef(u);
    const color = PLAYER_COLORS[u.owner] ?? 0xffffff;
    const mine = u.owner === s.activePlayer;
    const spent = mine && u.movesLeft <= 0 && u.hasAttacked;
    const pose = this.anim?.pose(u);
    const { x, y } = pose?.pos ?? u.pos;
    // With art, the token is a dark disc ringed in the team colour, so the picture reads on any team.
    // An embarked unit is drawn as its faction's boat (<prefix>-boat) with the unit standing in it.
    const artId = u.embarked ? `${u.defId.split('-')[0]}-boat` : u.defId;
    const riders = u.embarked ? [{ ...u, embarked: false }] : [];
    const tex = artTexture(artId);
    // A boat is drawn at least galley-sized, whoever is in it.
    const hull = u.embarked ? Math.max(BOAT_RADIUS, d.radius) : d.radius;
    const camo = camouflaged(s, u);
    const body = tex ? 0x231c19 : color;
    const edge = tex ? { width: 3, color } : { width: 2, color: 0x000000 };
    if (d.air) g.ellipse(x + 6, y + 10, d.radius * 0.9, d.radius * 0.5).fill({ color: 0x000000, alpha: 0.3 });
    if (u.id === ui.selectedId || ui.groupIds?.includes(u.id))
      g.circle(x, y, d.radius + 5).stroke({ width: 3, color: 0xffffff });
    else if (mine && !spent)
      g.circle(x, y, d.radius + 3).stroke({ width: 1.5, color: 0xffffff, alpha: 0.45 });
    if (ui.attackable.includes(u.id)) g.circle(x, y, d.radius + 5).stroke({ width: 3, color: C.bad });
    this.teamMark(x + d.radius * 0.85, y - d.radius * 0.85, u.owner);
    if (u.demon) {
      // A risen demon looks just as it did in Hell (ringed ember gold while a Pact binds it).
      this.drawDemon(u, x, y, d.radius, pose);
    } else if (d.sovereign) {
      g.star(x, y, 8, d.radius + 6, d.radius)
        .fill({ color, alpha: spent ? 0.5 : 1 })
        .stroke({ width: 2, color: 0x000000 });
      if (tex) g.circle(x, y, d.radius).fill({ color: body });
    } else if (d.air && tex)
      g.circle(x, y, d.radius)
        .fill({ color: body, alpha: 0.85 })
        .stroke({ ...edge, alpha: spent ? 0.5 : 1 });
    else if (d.air)
      g.poly([x, y - d.radius, x + d.radius, y, x, y + d.radius, x - d.radius, y])
        .fill({ color, alpha: spent ? 0.5 : 1 })
        .stroke({ width: 2, color: 0x000000 });
    else if (d.domain === 'naval') {
      // Ships: a hull shape with a wake.
      const r = hull;
      g.ellipse(x, y + r * 0.2, r * 1.25, r * 0.95).fill({ color: 0xbfe6ff, alpha: 0.25 });
      if (tex)
        g.ellipse(x, y, r * 1.15, r * 0.85)
          .fill({ color: body, alpha: 0.85 })
          .stroke({ ...edge });
      else
        g.poly([
          x - r,
          y - r * 0.5,
          x + r * 0.6,
          y - r * 0.5,
          x + r * 1.1,
          y,
          x + r * 0.6,
          y + r * 0.6,
          x - r,
          y + r * 0.6,
        ])
          .fill({ color, alpha: spent ? 0.5 : 1 })
          .stroke({ width: 2, color: 0x000000 });
    } else if (camo) {
      // Camouflaged in a forest: faded, ringed with leaves.
      g.circle(x, y, d.radius)
        .fill({ color: body, alpha: spent ? 0.25 : 0.45 })
        .stroke({ width: tex ? 2 : 1, color: tex ? color : 0x000000, alpha: 0.4 });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.ellipse(x + (d.radius + 2) * Math.cos(a), y + (d.radius + 2) * Math.sin(a), 4, 2.5).fill({
          color: 0x3f8a3a,
          alpha: 0.9,
        });
      }
    } else if (tex && isPainted(u.defId))
      // A painted figure stands on an oval base, like a miniature.
      g.ellipse(x, y + d.radius * 0.45, d.radius * 1.05, d.radius * 0.55)
        .fill({ color: body, alpha: spent ? 0.5 : 0.9 })
        .stroke(edge);
    else
      g.circle(x, y, d.radius)
        .fill({ color: body, alpha: spent ? 0.5 : 1 })
        .stroke(edge);
    if (u.demon) {
      // Drawn above.
    } else if (tex && isPainted(artId)) {
      // A painted figure stands on its token: feet (the 7/8 line of the frame) just below centre.
      const frame = hull * (d.air ? PAINTED_AIR : PAINTED_FRAME);
      this.sprite(
        tex,
        x + (pose?.dx ?? 0),
        y + hull * 0.55 + (pose?.dy ?? 0),
        frame * (pose?.scale ?? 1),
        camo ? 0.5 : spent ? 0.6 : 1,
        {
          flip: pose?.facing === -1,
          flash: pose?.flash ?? 0,
          bob: d.air ? d.radius * 0.12 : d.radius * 0.03,
          seed: u.id,
          anchorY: d.air ? 0.5 : 7 / 8,
        },
      );
      if (d.domain === 'naval' && riders.length)
        this.drawDeck(u, riders, x, y, frame, hull, pose, camo, spent);
    } else if (tex) {
      const size = d.domain === 'naval' ? d.radius * 2.3 : d.radius * (d.sovereign ? 1.95 : 1.9);
      this.sprite(
        tex,
        x + (pose?.dx ?? 0),
        y + (pose?.dy ?? 0),
        size * (pose?.scale ?? 1),
        camo ? 0.5 : spent ? 0.55 : 1,
        {
          flip: pose?.facing === -1,
          flash: pose?.flash ?? 0,
          bob: d.air ? d.radius * 0.12 : d.radius * 0.05,
          seed: u.id,
        },
      );
    } else {
      const t = label(d.glyph, Math.max(10, d.radius - 2), 0x10141a);
      t.style.stroke = { color: color, width: 0 };
      t.position.set(x, y);
      this.texts.addChild(t);
    }
    const w = d.radius * 2;
    // Above the token, or above a painted figure's head.
    // A painted figure's height depends on its size class (docs/sprites.md); fliers are centred.
    const figure = figureShare(d.radius);
    const barY =
      tex && isPainted(artId)
        ? d.air
          ? y - d.radius * 2.1 * figure - 6
          : y + hull * FEET - hull * PAINTED_FRAME * figure - 2
        : y - d.radius - 8;
    g.rect(x - w / 2, barY, w, 4).fill({ color: 0x000000, alpha: 0.6 });
    g.rect(x - w / 2, barY, (w * Math.max(0, u.hp)) / d.hp, 4).fill({
      color: u.hp / d.hp > 0.5 ? C.good : u.hp / d.hp > 0.25 ? 0xffd76a : C.bad,
    });
    // Amphibious units carry a small wave mark.
    if (d.domain === 'amphibious' && !d.sovereign)
      g.moveTo(x + 5 * Math.cos(Math.PI * 0.1), y + d.radius + 2 + 5 * Math.sin(Math.PI * 0.1))
        .arc(x, y + d.radius + 2, 5, Math.PI * 0.1, Math.PI * 0.9)
        .stroke({ width: 2, color: 0x7fd4ff });
    if (u.fortified && d.keywords.includes('fortify'))
      g.rect(x + d.radius - 4, y + d.radius - 6, 8, 8)
        .fill({ color: 0xd0d0d0 })
        .stroke({ width: 1, color: 0x000000 });
  }

  /**
   * The units aboard a painted boat, standing in a row on its deck at a third of the boat's frame,
   * facing the way it faces and bobbing with it.
   */
  private drawDeck(
    u: OwUnit,
    riders: OwUnit[],
    x: number,
    y: number,
    frame: number,
    radius: number,
    pose: ReturnType<OwAnimator['pose']> | undefined,
    camo: boolean,
    spent: boolean,
  ) {
    const facing = pose?.facing === -1 ? -1 : 1;
    // Deck line and middle in the boat's 256 px frame (docs/sprites.md: waterline at 192).
    const feetY = y + radius * FEET + (pose?.dy ?? 0) + ((DECK_Y - 224) / 256) * frame;
    const mid = x + (pose?.dx ?? 0) - facing * 0.03 * frame;
    const n = riders.length;
    const gap = Math.min(frame * 0.17, (frame * 0.5) / Math.max(1, n - 1));
    riders.forEach((r, i) => {
      const rt = artTexture(r.defId);
      if (!rt) return;
      const painted = isPainted(r.defId);
      const size = frame * (painted ? 0.5 : 0.3);
      this.sprite(
        rt,
        mid + facing * (i - (n - 1) / 2) * gap,
        feetY - (painted ? 0 : size / 2),
        size,
        camo ? 0.5 : spent ? 0.6 : 1,
        {
          flip: facing === -1,
          flash: pose?.flash ?? 0,
          bob: radius * 0.03,
          seed: u.id,
          anchorY: painted ? 7 / 8 : 0.5,
        },
      );
    });
  }

  private drawFx(s: OwState, ui: OwRenderUi) {
    const g = this.overlay;
    for (const e of ui.lastEvents) {
      const mover = e.t === 'moved' ? s.units[e.unitId] : undefined;
      if (e.t === 'moved' && !(mover && hiddenFrom(s, mover, ui.viewer ?? null))) {
        for (let i = 1; i < e.path.length; i++) {
          const a = e.path[i - 1]!;
          const b = e.path[i]!;
          const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 14));
          for (let k = 0; k < n; k++)
            g.circle(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, 2).fill({
              color: 0xffffff,
              alpha: 0.35,
            });
        }
      } else if (e.t === 'attacked') {
        const a = s.units[e.attackerId]?.pos ?? ui.movedFrom[e.attackerId];
        const b = s.units[e.targetId]?.pos ?? ui.movedFrom[e.targetId];
        if (a && b) g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 2, color: C.bad, alpha: 0.7 });
        if (b) this.floatText(b, `−${e.damage}${e.killed ? ' ✝' : ''}`, C.bad);
        if (a && e.retaliation)
          this.floatText(a, `−${e.retaliation}${e.attackerKilled ? ' ✝' : ''}`, 0xffb0a0);
      } else if (e.t === 'splashed') {
        const p = s.units[e.unitId]?.pos ?? ui.movedFrom[e.unitId];
        if (p) this.floatText(p, `−${e.damage}`, 0xffb0a0);
      }
    }
  }

  private floatText(p: Vec, text: string, color: number) {
    const t = label(text, 15, color);
    t.position.set(p.x + 18, p.y - 26);
    this.texts.addChild(t);
  }
}

function pointIn(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
