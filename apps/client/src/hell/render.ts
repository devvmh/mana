import { animNow } from '../motion.ts';
import { settings } from '../settings.ts';
import {
  type DemonIntent,
  type Hex,
  type HellEvent,
  type HellState,
  type Point,
  hex,
  hexCorners,
  hexDistance,
  hexKey,
  hexToPixel,
  hexAttraction,
  hexesInRange,
  huskAt,
  inMap,
  isGateOpen,
  ORIGIN,
  planAllDemons,
  unitDanger,
  FACTIONS,
} from '@mana/engine';
import { Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import { artTexture } from '../art.ts';
import type { HellAnimator } from './anim.ts';

export const HEX = 32;

/** Per-player unit colours in Hell (seat 1 blue, seat 2 orange), matching the Overworld. */
export const OWNER_COLORS: Record<string, { delver: number; warden: number }> = {
  p1: { delver: 0x8fc8ff, warden: 0xd9ecff },
  p2: { delver: 0xff8a5f, warden: 0xffc8b0 },
};

export const COLORS = {
  tileDeep: 0x5a1a14,
  tileEdge: 0x2a0d0a,
  tileStroke: 0x1a0705,
  heat: 0xff4a1f,
  well: 0xffc94d,
  sin: 0xc070ff,
  player: 0x8fc8ff,
  warden: 0xd9ecff,
  husk: 0x7c8466,
  larva: 0xc060ff,
  demon: 0x000000,
  demonStroke: 0xff3b2f,
  wandererStroke: 0xc070ff,
  red: 0xff3b2f,
  orange: 0xffa020,
  reach: 0x6ab0ff,
  spawn: 0x7fd58a,
  gold: 0xffd76a,
} as const;

export type RenderUi = {
  selectedId: string | null;
  reachable: Hex[];
  attackable: Hex[];
  spawnable: Hex[];
  hover: Hex | null;
  /** State after a hypothetical move, used to preview demon intents and danger. */
  preview: HellState | null;
  /** Events from the last command, drawn as fading marks (trails, catches, harvest). */
  lastEvents: HellEvent[];
  /** Demon positions before the last end turn, for trails. */
  trailFrom: Record<string, Hex>;
};

const px = (h: Hex): Point => hexToPixel(h, HEX);
const flat = (pts: Point[]) => pts.flatMap((p) => [p.x, p.y]);
const label = (text: string, size: number, fill: number, weight: 'normal' | 'bold' = 'bold') => {
  const t = new Text({
    text,
    style: { fontFamily: 'system-ui, sans-serif', fontSize: size, fill, fontWeight: weight },
    resolution: 2,
  });
  t.anchor.set(0.5);
  return t;
};

/** Draws a HellState. Fully redraws on every change; the board is small enough that this is cheap. */
export class HellRenderer {
  readonly root = new Container({ label: 'hell' });
  private readonly tiles = new Graphics({ label: 'tiles' });
  private readonly overlay = new Graphics({ label: 'overlay' });
  private readonly marks = new Graphics({ label: 'marks' });
  /** Team marks over the pieces (accessibility). */
  private readonly teamMarks = new Graphics({ label: 'team-marks' });
  private readonly bodies = new Graphics({ label: 'bodies' });
  private readonly intents = new Graphics({ label: 'intents' });
  /** Living Heat and Sin: rising embers and shimmer on hot hexes, a pulsing glow on sinful wells. */
  private readonly ambience = new Graphics({ label: 'ambience' });
  private ambientAt = -1;
  private ambientDrawn = false;
  private readonly texts = new Container({ label: 'texts' });
  /** Painted pieces: ground (wells, gates, husks) under the bodies layer, figures above it. */
  private readonly ground = new Container({ label: 'ground-sprites' });
  private readonly figures = new Container({ label: 'figure-sprites' });
  private used = new Map<Container, number>();
  /** Art prefix per owner (sky, cin, tide, thorn), for faction-painted Delvers, Wardens and Gates. */
  private prefixes: Record<string, string> = {};
  private drawnRadius = -1;
  /** Plays the last command back (walks, spawns, strikes); null draws the state as is. */
  anim: HellAnimator | null = null;
  private busy = false;

  /** Where a piece is drawn this frame (mid-walk while animating). */
  private at(id: string, h: Hex): Point {
    return this.busy && this.anim ? this.anim.pos(id, h) : px(h);
  }

  private fade(id: string): number {
    return this.busy && this.anim ? this.anim.alpha(id) : 1;
  }

  constructor() {
    this.root.addChild(
      this.tiles,
      this.overlay,
      this.marks,
      this.ground,
      this.intents,
      this.bodies,
      this.figures,
      this.ambience,
      this.texts,
      this.teamMarks,
    );
  }

  /**
   * Heat and Sin, alive: called every frame (t in seconds; a fixed t with Reduce motion on).
   * Heat shimmers and sheds embers, more for hotter hexes. Sin glows round its well, pulsing
   * faster as it nears a hatching, with motes circling once it's close.
   */
  ambient(s: HellState, t: number) {
    const g = this.ambience;
    const live = Object.values(s.heat).some((v) => v > 0) || Object.values(s.sin).some((v) => v > 0);
    if (!live && !this.ambientDrawn) return;
    // About 30 frames a second is plenty for embers.
    if (live && Math.abs(t - this.ambientAt) < 1 / 30 && t !== 0) return;
    this.ambientAt = t;
    this.ambientDrawn = live;
    g.clear();
    const hash = (k: string) => {
      let h = 0;
      for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
      return ((h >>> 0) % 1000) / 1000;
    };
    for (const [k, v] of Object.entries(s.heat)) {
      if (v <= 0) continue;
      const [q, r] = k.split(',').map(Number) as [number, number];
      const c = px(hex(q, r));
      const seed = hash(k);
      const flicker = 0.5 + 0.5 * Math.sin(t * 5 + seed * 20);
      g.poly(flat(hexCorners(c, HEX - 6))).fill({
        color: COLORS.heat,
        alpha: 0.05 + 0.05 * flicker * Math.min(v, 4),
      });
      const embers = Math.min(2 + v, 7);
      for (let i = 0; i < embers; i++) {
        const ph = (t * (0.35 + 0.1 * (i % 3)) + seed + i / embers) % 1;
        const x = c.x + Math.sin((seed + i) * 9.1 + t * 1.3) * HEX * 0.45;
        const y = c.y + HEX * 0.4 - ph * HEX * 1.1;
        g.circle(x, y, 2.2 + (i % 2) * 1.2).fill({
          color: i % 2 ? 0xffd27a : 0xff7a2a,
          alpha: (1 - ph) * 0.95,
        });
      }
    }
    for (const w of Object.values(s.map.wells)) {
      const sin = s.sin[hexKey(w.hex)] ?? 0;
      if (sin <= 0) continue;
      const frac = Math.min(1, sin / s.tuning.sin.threshold);
      const c = px(w.hex);
      const seed = hash(hexKey(w.hex));
      const pulse = 0.5 + 0.5 * Math.sin(t * (1.5 + frac * 5) + seed * 10);
      g.circle(c.x, c.y, HEX * (0.45 + 0.12 * pulse)).fill({
        color: COLORS.sin,
        alpha: 0.08 + 0.22 * frac * pulse,
      });
      if (frac >= 0.6) {
        const motes = frac >= 0.85 ? 5 : 3;
        for (let i = 0; i < motes; i++) {
          const a = t * (1 + frac) + (i / motes) * Math.PI * 2 + seed * 6;
          g.circle(c.x + Math.cos(a) * HEX * 0.8, c.y + Math.sin(a) * HEX * 0.55, 3).fill({
            color: COLORS.sin,
            alpha: 0.9,
          });
        }
      }
    }
  }

  /** Tell the renderer which faction each owner plays, so their pieces wear that faction's art. */
  setFactions(factions: Record<string, string | undefined>) {
    this.prefixes = {};
    for (const [owner, f] of Object.entries(factions)) {
      const id = f ? Object.keys(FACTIONS[f]?.units ?? {})[0] : undefined;
      if (id) this.prefixes[owner] = id.split('-')[0]!;
    }
  }

  /** The owner's faction picture for a piece, else the shared one. */
  private pieceArt(owner: string, piece: 'delver' | 'warden' | 'gate'): Texture | undefined {
    const prefix = this.prefixes[owner];
    return (prefix ? artTexture(`${prefix}-${piece}`) : undefined) ?? artTexture(`hell-${piece}`);
  }

  /** Place a pooled sprite. anchorY 1 puts (x, y) at the frame's bottom edge; 0.5 centres it. */
  private sprite(
    layer: Container,
    tex: Texture,
    x: number,
    y: number,
    size: number,
    opts: { alpha?: number; anchorY?: number; tint?: number } = {},
  ) {
    const i = this.used.get(layer) ?? 0;
    this.used.set(layer, i + 1);
    let sp = layer.children[i] as Sprite | undefined;
    if (!sp) {
      sp = new Sprite();
      layer.addChild(sp);
    }
    sp.texture = tex;
    sp.anchor.set(0.5, opts.anchorY ?? 1);
    sp.position.set(x, y);
    sp.width = size;
    sp.height = size;
    sp.alpha = opts.alpha ?? 1;
    sp.tint = opts.tint ?? 0xffffff;
    sp.visible = true;
  }

  extent(s: HellState): { width: number; height: number } {
    const w = (px(hex(s.map.radius, 0)).x + HEX) * 2;
    return { width: w, height: w };
  }

  render(s: HellState, ui: RenderUi): void {
    if (this.drawnRadius !== s.map.radius) this.drawTiles(s);
    for (const g of [this.overlay, this.marks, this.bodies, this.intents, this.teamMarks]) g.clear();
    for (const c of this.texts.removeChildren()) c.destroy();
    this.used.clear();

    this.busy = this.anim?.busy() ?? false;
    const view = ui.preview ?? s;
    this.drawOverlay(view, ui);
    this.drawMarks(view);
    // Mid-playback, the demons' plans and danger marks would describe where pieces end up, not
    // where they are: show them once the playback is over.
    const intents = this.busy ? [] : planAllDemons(view);
    if (this.busy) this.drawAnimFx();
    else {
      this.drawFx(ui);
      this.drawIntents(view, intents);
    }
    this.drawBodies(view, ui, intents);
    for (const layer of [this.ground, this.figures]) {
      const n = this.used.get(layer) ?? 0;
      layer.children.forEach((c, i) => (c.visible = i < n));
    }
  }

  private drawTiles(s: HellState) {
    this.tiles.clear();
    for (const h of hexesInRange(ORIGIN, s.map.radius)) {
      const t = 1 - hexDistance(h, ORIGIN) / (s.map.radius + 1);
      const lerp = (a: number, b: number, sh: number) =>
        Math.round(((a >> sh) & 255) * t + ((b >> sh) & 255) * (1 - t));
      const color =
        (lerp(COLORS.tileDeep, COLORS.tileEdge, 16) << 16) |
        (lerp(COLORS.tileDeep, COLORS.tileEdge, 8) << 8) |
        lerp(COLORS.tileDeep, COLORS.tileEdge, 0);
      this.tiles
        .poly(flat(hexCorners(px(h), HEX - 1)))
        .fill({ color })
        .stroke({ width: 1, color: COLORS.tileStroke });
    }
    this.drawnRadius = s.map.radius;
  }

  private hexFill(h: Hex, color: number, alpha: number, inset = 2) {
    this.overlay.poly(flat(hexCorners(px(h), HEX - inset))).fill({ color, alpha });
  }

  private drawOverlay(s: HellState, ui: RenderUi) {
    for (const [k, v] of Object.entries(s.heat)) {
      const [q, r] = k.split(',').map(Number) as [number, number];
      this.hexFill(hex(q, r), COLORS.heat, Math.min(0.12 * v, 0.6));
    }
    for (const h of ui.spawnable) this.hexFill(h, COLORS.spawn, 0.3, 4);
    for (const h of ui.reachable) this.hexFill(h, COLORS.reach, 0.22, 4);
    if (ui.hover && ui.reachable.some((h) => hexKey(h) === hexKey(ui.hover!))) {
      this.overlay.poly(flat(hexCorners(px(ui.hover), HEX - 3))).stroke({ width: 2, color: COLORS.reach });
    }
  }

  private drawMarks(s: HellState) {
    const g = this.marks;
    for (const w of Object.values(s.map.wells)) {
      const p = px(w.hex);
      const fouled = !!huskAt(s, w.hex);
      const size =
        w.yield >= s.tuning.wells.deep ? 'deep' : w.yield >= s.tuning.wells.middling ? 'middling' : 'shallow';
      const wellTex = artTexture(`hell-well-${size}`);
      if (wellTex) {
        this.sprite(this.ground, wellTex, p.x, p.y + HEX * 0.55, HEX * 1.5, {
          tint: fouled ? 0x777766 : 0xffffff,
        });
      } else
        g.circle(p.x, p.y, 4 + w.yield * 2).fill({ color: fouled ? 0x555544 : COLORS.well, alpha: 0.95 });
      const sin = s.sin[hexKey(w.hex)] ?? 0;
      if (sin > 0) {
        const frac = Math.min(1, sin / s.tuning.sin.threshold);
        const r = HEX * 0.62;
        // arc() continues the current path, so start a fresh subpath at the arc's first point.
        g.moveTo(p.x, p.y - r)
          .arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2)
          .stroke({
            width: 3,
            color: COLORS.sin,
            alpha: 0.9,
          });
      }
      const t = wellTex ? label(String(w.yield), 11, COLORS.gold) : label(String(w.yield), 10, 0x2a1200);
      t.position.set(p.x, wellTex ? p.y + HEX * 0.62 : p.y);
      this.texts.addChild(t);
    }
    for (const gate of s.gates) {
      const p = px(gate.hex);
      const open = isGateOpen(gate);
      const gc = (OWNER_COLORS[gate.owner] ?? OWNER_COLORS.p1!).delver;
      const gateTex = this.pieceArt(gate.owner, 'gate');
      if (gateTex) {
        g.ellipse(p.x, p.y + HEX * 0.45, HEX * 0.75, HEX * 0.32).stroke({
          width: 3,
          color: open ? gc : 0x666666,
        });
        if (gate.mobile)
          this.sprite(this.ground, gateTex, p.x, p.y - HEX * 0.1, HEX * 1.7, {
            anchorY: 0.5,
            alpha: open ? 0.95 : 0.5,
          });
        else
          this.sprite(this.ground, gateTex, p.x, p.y + HEX * 0.5, HEX * 1.7, {
            tint: open ? 0xffffff : 0x777777,
          });
      } else if (gate.mobile) {
        // Gate-Shade: a ghostly ring rather than a square.
        g.circle(p.x, p.y, 16).fill({ color: gc, alpha: open ? 0.15 : 0.05 });
        g.circle(p.x, p.y, 16).stroke({ width: 3, color: open ? gc : 0x666666, alpha: 0.9 });
        g.circle(p.x, p.y, 10).stroke({ width: 1.5, color: open ? gc : 0x666666, alpha: 0.6 });
      } else g.roundRect(p.x - 14, p.y - 14, 28, 28, 5).stroke({ width: 3, color: open ? gc : 0x666666 });
      for (let i = 0; i < s.tuning.gate.seal; i++) {
        g.circle(p.x - 8 + i * 8, p.y + 20, 3)
          .fill({ color: i < gate.seal ? gc : 0x333333 })
          .stroke({ width: 1, color: 0x000000 });
      }
      if (!open) {
        g.moveTo(p.x - 10, p.y - 10)
          .lineTo(p.x + 10, p.y + 10)
          .moveTo(p.x + 10, p.y - 10)
          .lineTo(p.x - 10, p.y + 10);
        g.stroke({ width: 3, color: COLORS.red });
      }
    }
    const crack = s.wanderer.crack;
    if (crack) {
      const p = px(crack);
      g.moveTo(p.x - 14, p.y - 10)
        .lineTo(p.x - 4, p.y)
        .lineTo(p.x - 8, p.y + 4)
        .lineTo(p.x + 6, p.y + 12)
        .moveTo(p.x + 2, p.y - 12)
        .lineTo(p.x + 4, p.y - 2)
        .lineTo(p.x + 14, p.y + 2);
      g.stroke({ width: 3, color: COLORS.wandererStroke });
    }
  }

  private drawIntents(s: HellState, intents: DemonIntent[]) {
    const g = this.intents;
    for (const intent of intents) {
      const demon = s.demons.find((d) => d.id === intent.demonId);
      if (!demon) continue;
      // Possible reach after the following phase: faint orange.
      const later = s.tuning.demon.move + 1;
      for (const h of hexesInRange(intent.end, later)) {
        if (inMap(s, h)) g.poly(flat(hexCorners(px(h), HEX - 2))).fill({ color: COLORS.orange, alpha: 0.05 });
      }
      // Red: it strikes these hexes this phase (it doesn't move). Orange: where it ends up next
      // to, so it could strike there the phase after, unless you move away.
      for (const h of intent.reach) {
        g.poly(flat(hexCorners(px(h), HEX - 4))).stroke({ width: 2, color: COLORS.red, alpha: 0.85 });
      }
      if (!intent.strike) {
        for (const h of intent.next) {
          g.poly(flat(hexCorners(px(h), HEX - 4))).stroke({ width: 2, color: COLORS.orange, alpha: 0.7 });
        }
      }
      if (intent.path.length > 0) {
        const pts = [demon.hex, ...intent.path].map(px);
        g.moveTo(pts[0]!.x, pts[0]!.y);
        for (const p of pts.slice(1)) g.lineTo(p.x, p.y);
        g.stroke({ width: 4, color: COLORS.red, alpha: 0.9 });
        const a = pts[pts.length - 2]!;
        const b = pts[pts.length - 1]!;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        g.poly([
          b.x,
          b.y,
          b.x - 12 * Math.cos(ang - 0.5),
          b.y - 12 * Math.sin(ang - 0.5),
          b.x - 12 * Math.cos(ang + 0.5),
          b.y - 12 * Math.sin(ang + 0.5),
        ]).fill({ color: COLORS.red });
      }
      // The gaze: a dotted line from where it ends up to what it's after, with the pull's strength.
      if (intent.target && !intent.drifting && demon.kind !== 'wanderer') {
        const pull = hexAttraction(s, intent.target);
        if (pull > 0) {
          const a = px(intent.end);
          const b = px(intent.target);
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          const n = Math.floor(len / 10);
          for (let i = 1; i < n; i += 2) {
            const t0 = i / n;
            const t1 = Math.min(1, (i + 1) / n);
            g.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0).lineTo(
              a.x + (b.x - a.x) * t1,
              a.y + (b.y - a.y) * t1,
            );
          }
          g.stroke({ width: 2, color: COLORS.demonStroke, alpha: 0.55 });
          g.circle(b.x, b.y, HEX * 0.55).stroke({ width: 2, color: COLORS.demonStroke, alpha: 0.7 });
          const t = label(String(pull), 12, COLORS.demonStroke);
          t.position.set(b.x + HEX * 0.55, b.y - HEX * 0.55);
          this.texts.addChild(t);
        }
      }
      if (intent.tie || intent.drifting) {
        const p = px(demon.hex);
        const t = label(intent.tie ? '?' : '~', 18, COLORS.gold);
        t.position.set(p.x + HEX * 0.8, p.y - HEX * 0.8);
        this.texts.addChild(t);
      }
    }
  }

  private drawBodies(s: HellState, ui: RenderUi, intents: DemonIntent[]) {
    const g = this.bodies;
    for (const husk of Object.values(s.husks)) {
      const p = px(husk.hex);
      const huskTex = artTexture('hell-husk');
      if (huskTex) {
        this.sprite(this.ground, huskTex, p.x, p.y + HEX * 0.3, HEX * 1.8);
        this.hpText({ x: p.x, y: p.y + HEX * 0.5 }, husk.hp);
        continue;
      }
      g.poly([
        p.x - 12,
        p.y - 4,
        p.x - 4,
        p.y - 13,
        p.x + 9,
        p.y - 10,
        p.x + 13,
        p.y + 3,
        p.x + 4,
        p.y + 12,
        p.x - 10,
        p.y + 9,
      ])
        .fill({ color: COLORS.husk })
        .stroke({ width: 2, color: 0x2a2e22 });
      this.hpText(p, husk.hp);
    }
    for (const larva of Object.values(s.larvae)) {
      const p = this.at(larva.id, larva.hex);
      const larvaTex = artTexture('hell-larva');
      if (larvaTex) {
        this.sprite(this.figures, larvaTex, p.x, p.y + HEX * 0.45, HEX * 1.6, { alpha: this.fade(larva.id) });
        this.hpText({ x: p.x, y: p.y + HEX * 0.5 }, larva.hp);
        continue;
      }
      g.poly([p.x, p.y - 13, p.x + 11, p.y, p.x, p.y + 13, p.x - 11, p.y])
        .fill({ color: COLORS.larva })
        .stroke({ width: 2, color: 0x3a0a55 });
      this.hpText(p, larva.hp);
    }
    if (this.busy && this.anim) {
      for (const gh of this.anim.ghosts) {
        const a = this.anim.ghostAlpha(gh);
        const tex =
          a === null
            ? undefined
            : this.pieceArt(gh.unit.owner, gh.unit.kind === 'warden' ? 'warden' : 'delver');
        if (a === null || !tex) continue;
        const p = px(gh.unit.hex);
        this.sprite(this.figures, tex, p.x, p.y + HEX * 0.3 + (HEX * 2.1) / 8 + (1 - a) * 6, HEX * 2.1, {
          alpha: a,
          anchorY: 1,
          tint: a < 1 ? 0xff7766 : 0xffffff,
        });
      }
    }
    for (const u of Object.values(s.units)) {
      const p = this.at(u.id, u.hex);
      const shown = this.fade(u.id);
      if (shown <= 0) continue;
      const fresh = u.spawnedTurn >= s.turn;
      const selected = u.id === ui.selectedId;
      const palette = OWNER_COLORS[u.owner] ?? OWNER_COLORS.p1!;
      const color = u.kind === 'warden' ? palette.warden : palette.delver;
      if (selected) g.circle(p.x, p.y, 17).stroke({ width: 3, color: 0xffffff });
      else if (!fresh && !this.busy && (u.movesLeft > 0 || !u.hasAttacked))
        g.circle(p.x, p.y, 16).stroke({ width: 1.5, color: 0xffffff, alpha: 0.5 });
      if (settings().teamMarks) {
        // Shape, not just colour, says whose piece it is: Blue a circle, Red a square.
        const mx = p.x + 11;
        const my = p.y - 13;
        const m = this.teamMarks;
        if (u.owner === 'p1') m.circle(mx, my, 5);
        else m.rect(mx - 5, my - 5, 10, 10);
        m.fill({ color }).stroke({ width: 2, color: 0x000000 });
      }
      const unitTex = this.pieceArt(u.owner, u.kind === 'warden' ? 'warden' : 'delver');
      if (unitTex) {
        // A painted piece stands on an owner-coloured base, like the Overworld's miniatures.
        g.ellipse(p.x, p.y + HEX * 0.3, HEX * 0.5, HEX * 0.22)
          .fill({ color: 0x000000, alpha: 0.4 })
          .stroke({ width: 3, color, alpha: fresh ? 0.55 : 1 });
        this.sprite(this.figures, unitTex, p.x, p.y + HEX * 0.3 + (HEX * 2.1) / 8, HEX * 2.1, {
          alpha: (fresh ? 0.55 : 1) * shown,
          anchorY: 1,
        });
      } else if (u.kind === 'warden') {
        g.poly(flat(hexCorners(p, 13)))
          .fill({ color, alpha: fresh ? 0.55 : 1 })
          .stroke({ width: 2, color: 0x1b3550 });
      } else {
        g.circle(p.x, p.y, 11)
          .fill({ color, alpha: fresh ? 0.55 : 1 })
          .stroke({ width: 2, color: 0x1b3550 });
      }
      if (!unitTex) {
        const t = label(u.kind === 'warden' ? 'W' : 'D', 11, 0x10243a);
        t.position.set(p.x, p.y);
        this.texts.addChild(t);
      }
      for (let i = 0; i < u.hp; i++)
        g.rect(p.x - 9 + i * 5, p.y + 14, 4, 3)
          .fill({ color: 0x7fd58a })
          .stroke({ width: 0.5, color: 0x000000 });
      if (u.bloodiedUntil >= s.turn) g.circle(p.x - 12, p.y - 12, 3.5).fill({ color: 0xb01010 });
      const danger = this.busy ? 'safe' : unitDanger(s, u.id, intents);
      if (danger !== 'safe') {
        g.circle(p.x + 12, p.y - 12, 5.5)
          .fill({ color: danger === 'red' ? COLORS.red : COLORS.orange })
          .stroke({ width: 1.5, color: 0x000000 });
      }
    }
    for (const h of ui.attackable) {
      const p = px(h);
      g.circle(p.x, p.y, 17).stroke({ width: 3, color: COLORS.red });
    }
    for (const d of s.demons) {
      const p = this.at(d.id, d.hex);
      const shown = this.fade(d.id);
      const stroke = d.kind === 'wanderer' ? COLORS.wandererStroke : COLORS.demonStroke;
      g.circle(p.x, p.y, HEX * Math.sqrt(3) * (s.tuning.demon.sense + 0.5)).stroke({
        width: 1,
        color: stroke,
        alpha: 0.18,
      });
      const demonTex = artTexture(d.kind === 'wanderer' ? 'hell-demon-wanderer' : 'hell-demon-resident');
      if (demonTex) {
        g.ellipse(p.x, p.y + HEX * 0.35, HEX * 0.7, HEX * 0.3)
          .fill({ color: COLORS.demon, alpha: 0.6 })
          .stroke({ width: 3, color: stroke });
        this.sprite(this.figures, demonTex, p.x, p.y + HEX * 0.35 + (HEX * 2.4) / 8, HEX * 2.4, {
          alpha: shown,
        });
        continue;
      }
      g.circle(p.x, p.y, HEX * 0.85)
        .fill({ color: COLORS.demon })
        .stroke({ width: 3, color: stroke });
      g.circle(p.x - 7, p.y - 4, 3).fill({ color: stroke });
      g.circle(p.x + 7, p.y - 4, 3).fill({ color: stroke });
    }
  }

  private hpText(p: Point, hp: number) {
    const t = label(String(hp), 10, 0xffffff);
    t.position.set(p.x, p.y);
    this.texts.addChild(t);
  }

  /** The playback's effects: strikes, spawn rings, floating harvest, and the computer's cue. */
  private drawAnimFx() {
    const g = this.marks;
    const t = animNow();
    for (const f of this.anim!.fx) {
      const k = (t - f.t0) / f.dur;
      if (k < 0 || k > 1) continue;
      if (f.kind === 'cue') {
        const pulse = 0.5 + 0.5 * Math.sin(k * Math.PI * 3);
        const [a, ...rest] = f.pts;
        if (!a) continue;
        for (const b of rest) {
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 3, color: COLORS.gold, alpha: 0.7 });
          g.circle(b.x, b.y, HEX * 0.55).stroke({ width: 2.5, color: COLORS.gold, alpha: 0.8 });
        }
        g.circle(a.x, a.y, HEX * (0.75 + 0.25 * pulse)).stroke({ width: 4, color: COLORS.gold, alpha: 0.95 });
      } else if (f.kind === 'ring') {
        g.circle(f.at.x, f.at.y, HEX * (0.4 + 0.7 * k)).stroke({ width: 4, color: f.color, alpha: 1 - k });
      } else if (f.kind === 'strike') {
        // The striker's line reaches out, then the target flashes with a cross.
        const reach = Math.min(1, k * 2);
        g.moveTo(f.from.x, f.from.y)
          .lineTo(f.from.x + (f.at.x - f.from.x) * reach, f.from.y + (f.at.y - f.from.y) * reach)
          .stroke({ width: 4, color: f.color, alpha: 0.85 });
        if (k > 0.4) {
          const a = 1 - (k - 0.4) / 0.6;
          const r = HEX * 0.45;
          g.moveTo(f.at.x - r, f.at.y - r)
            .lineTo(f.at.x + r, f.at.y + r)
            .moveTo(f.at.x + r, f.at.y - r)
            .lineTo(f.at.x - r, f.at.y + r)
            .stroke({ width: 5, color: f.color, alpha: a });
          g.circle(f.at.x, f.at.y, HEX * 0.7).stroke({ width: 3, color: f.color, alpha: a });
        }
      } else {
        const tx = label(f.text, 14, COLORS.gold);
        tx.position.set(f.at.x, f.at.y - HEX * (0.6 + 0.6 * k));
        tx.alpha = 1 - k * k;
        this.texts.addChild(tx);
      }
    }
  }

  /** Marks from the last command: demon trails, catches, bites and harvest. */
  private drawFx(ui: RenderUi) {
    const g = this.marks;
    const trail = { ...ui.trailFrom };
    for (const e of ui.lastEvents) {
      if (e.t === 'demonMoved') {
        const from = trail[e.demonId];
        if (!from) continue;
        // Trails can span two phases; draw each step as a dotted segment.
        const pts = [from, ...e.path].map(px);
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1]!;
          const b = pts[i]!;
          for (let k = 0; k < 5; k++) {
            const f = k / 5;
            g.circle(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, 2).fill({ color: COLORS.red, alpha: 0.5 });
          }
        }
        trail[e.demonId] = e.path[e.path.length - 1] ?? from;
      } else if (e.t === 'devoured' || e.t === 'corrupted' || (e.t === 'larvaAttacked' && e.killed)) {
        const p = px(e.hex);
        const color = e.t === 'corrupted' ? COLORS.sin : COLORS.red;
        g.moveTo(p.x - 12, p.y - 12)
          .lineTo(p.x + 12, p.y + 12)
          .moveTo(p.x + 12, p.y - 12)
          .lineTo(p.x - 12, p.y + 12);
        g.stroke({ width: 4, color });
      } else if (e.t === 'harvested') {
        const p = px(e.hex);
        const t = label(`+${e.amount}`, 13, COLORS.gold);
        t.position.set(p.x, p.y - HEX * 0.75);
        this.texts.addChild(t);
      }
    }
  }
}
