import type { OwMap, Vec } from './types.ts';

const poly = (...xy: number[]): Vec[] => {
  const out: Vec[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! });
  return out;
};

/** Mirror a polygon through the map centre so both sides get the same terrain. */
const mirror = (w: number, h: number, pts: Vec[]): Vec[] => pts.map((p) => ({ x: w - p.x, y: h - p.y }));

const W = 2400;
const H = 1600;

const westForest = poly(620, 260, 820, 220, 900, 380, 780, 500, 600, 440);
const westCliff = poly(700, 1080, 860, 1020, 920, 1180, 760, 1250);
const westPond = poly(380, 700, 470, 660, 520, 740, 450, 800, 370, 780);

/**
 * River Crossing: a river runs north–south through the middle with three fords. Forests and
 * cliffs shape the approaches. Point-symmetric so neither seat has better ground.
 */
export const RIVER_CROSSING: OwMap = {
  id: 'river-crossing',
  name: 'River Crossing',
  width: W,
  height: H,
  terrain: [
    // River, broken into segments by fords at y≈300, y≈800 and y≈1300.
    { kind: 'water', points: poly(1150, 0, 1250, 0, 1270, 230, 1140, 230) },
    { kind: 'water', points: poly(1140, 380, 1270, 380, 1290, 720, 1130, 720) },
    { kind: 'water', points: poly(1110, 880, 1270, 880, 1260, 1220, 1130, 1220) },
    { kind: 'water', points: poly(1130, 1370, 1260, 1370, 1250, 1600, 1150, 1600) },
    { kind: 'forest', points: westForest },
    { kind: 'forest', points: mirror(W, H, westForest) },
    { kind: 'forest', points: poly(1300, 560, 1480, 520, 1540, 680, 1380, 740) },
    { kind: 'forest', points: mirror(W, H, poly(1300, 560, 1480, 520, 1540, 680, 1380, 740)) },
    { kind: 'cliff', points: westCliff },
    { kind: 'cliff', points: mirror(W, H, westCliff) },
    { kind: 'water', points: westPond },
    { kind: 'water', points: mirror(W, H, westPond) },
  ],
  starts: [
    { x: 260, y: 800 },
    { x: W - 260, y: H - 800 },
  ],
  // Two safe-ish rifts per side, and one contested at the middle ford.
  rifts: [
    { x: 560, y: 1300 },
    { x: 820, y: 700 },
    { x: W / 2, y: H / 2 },
    { x: W - 820, y: H - 700 },
    { x: W - 560, y: H - 1300 },
  ],
};

export const OW_MAPS: Record<string, OwMap> = { [RIVER_CROSSING.id]: RIVER_CROSSING };
