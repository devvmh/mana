import {
  type Hex,
  type Point,
  hex,
  hexCorners,
  hexDistance,
  hexKey,
  hexesInRange,
  hexToPixel,
} from '@mana/engine';
import { Container, Graphics } from 'pixi.js';

export const HEX_SIZE = 32;
export const HELL_RADIUS = 7;

const FACTION_COLORS = {
  concord: 0x8fc8ff,
  tidecourt: 0x3fd0c0,
  cinder: 0xff7a2f,
  thornwild: 0x7fcf5a,
} as const;

/**
 * M0 placeholder scene: a Hell-style hex field with wells, two lairs, a pair of demons
 * and a few faction-coloured units. Nothing here is game state yet.
 */
export function buildHellPreview(): { root: Container; width: number; height: number } {
  const root = new Container({ label: 'hell-preview' });
  const tiles = new Graphics({ label: 'tiles' });
  const center = hex(0, 0);
  const lairs: Hex[] = [hex(-2, 1), hex(2, -1)];
  const wells = new Map<string, number>();
  for (const h of hexesInRange(center, HELL_RADIUS)) {
    const d = hexDistance(h, center);
    if ((h.q * 7 + h.r * 13) % 9 === 0 && d >= 1) wells.set(hexKey(h), d <= 2 ? 4 : d <= 4 ? 2 : 1);
  }

  for (const h of hexesInRange(center, HELL_RADIUS)) {
    const p = hexToPixel(h, HEX_SIZE);
    const depth = 1 - hexDistance(h, center) / (HELL_RADIUS + 1);
    const shade = Math.round(40 + depth * 50);
    const fill = (shade << 16) | (Math.round(shade * 0.28) << 8) | Math.round(shade * 0.22);
    tiles
      .poly(flat(hexCorners(p, HEX_SIZE - 1)))
      .fill({ color: fill })
      .stroke({ width: 1, color: 0x2a0d0a });
  }
  root.addChild(tiles);

  const marks = new Graphics({ label: 'marks' });
  for (const [key, yieldAmount] of wells) {
    const [q, r] = key.split(',').map(Number) as [number, number];
    const p = hexToPixel(hex(q, r), HEX_SIZE);
    marks.circle(p.x, p.y, 4 + yieldAmount * 2).fill({ color: 0xffc94d, alpha: 0.9 });
  }
  for (const lair of lairs) {
    const p = hexToPixel(lair, HEX_SIZE);
    marks
      .poly(flat(hexCorners(p, HEX_SIZE - 4)))
      .fill({ color: 0x050202 })
      .stroke({ width: 2, color: 0x7a1010 });
  }
  root.addChild(marks);

  const units = new Graphics({ label: 'units' });
  const gates: [Hex, number][] = [
    [hex(-7, 3), FACTION_COLORS.concord],
    [hex(7, -3), FACTION_COLORS.cinder],
    [hex(3, 4), FACTION_COLORS.tidecourt],
    [hex(-3, -4), FACTION_COLORS.thornwild],
  ];
  for (const [g, color] of gates) {
    const p = hexToPixel(g, HEX_SIZE);
    units.circle(p.x, p.y, 13).fill({ color }).stroke({ width: 2, color: 0x000000 });
  }
  // Demons: huge silhouettes with a red sense ring.
  for (const d of [hex(-1, 0), hex(3, -2)]) {
    const p = hexToPixel(d, HEX_SIZE);
    units.circle(p.x, p.y, HEX_SIZE * 4.5).stroke({ width: 2, color: 0xff3b2f, alpha: 0.35 });
    units
      .circle(p.x, p.y, HEX_SIZE * 0.85)
      .fill({ color: 0x000000 })
      .stroke({ width: 3, color: 0xff3b2f });
  }
  root.addChild(units);

  const extent = hexToPixel(hex(HELL_RADIUS, 0), HEX_SIZE).x + HEX_SIZE;
  return { root, width: extent * 2, height: extent * 2 };
}

const flat = (points: Point[]): number[] => points.flatMap((p) => [p.x, p.y]);
