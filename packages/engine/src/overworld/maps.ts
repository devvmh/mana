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
  // Starts sit on nav-cell centres (CELL = 20), which mirror onto cell centres. A start on a cell
  // edge lands in a different cell from its mirror image, and the two seats stop being mirrors.
  // Close enough that armies meet by turn 3 or so; clear of the west pond and cliff.
  starts: [
    { x: 570, y: 950 },
    { x: W - 570, y: H - 950 },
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

// Point-symmetric (like the whole map): each corner has its twin at (W - x, H - y).
const lagoon = poly(1010, 590, 1390, 570, 1480, 800, 1390, 1010, 1010, 1030, 920, 800);
const northChannel = poly(1125, 360, 1285, 360, 1290, 780, 1110, 780);
const northMouth = poly(1135, 0, 1275, 0, 1265, 170, 1145, 170);
const westChannel = poly(640, 1060, 1000, 860, 1060, 980, 700, 1190);
const westInlet = poly(470, 1060, 650, 1020, 730, 1180, 600, 1290, 460, 1200);
const deltaForest = poly(560, 300, 760, 260, 830, 420, 700, 520, 560, 450);
const deltaForest2 = poly(1500, 1120, 1680, 1080, 1720, 1240, 1560, 1290);
const deltaCliff = poly(820, 620, 930, 560, 960, 700, 860, 740);

/**
 * River Delta: a lagoon in the middle, with channels to the north and south edges and an inlet
 * reaching towards each base. The channels have fords: armies cross there, ships can't.
 * Point-symmetric. Water polygons overlap generously so ships sail across the seams.
 */
export const RIVER_DELTA: OwMap = {
  id: 'river-delta',
  name: 'River Delta',
  width: W,
  height: H,
  terrain: [
    { kind: 'water', points: lagoon },
    { kind: 'water', points: northChannel },
    { kind: 'water', points: mirror(W, H, northChannel) },
    { kind: 'water', points: northMouth },
    { kind: 'water', points: mirror(W, H, northMouth) },
    { kind: 'water', points: westChannel },
    { kind: 'water', points: mirror(W, H, westChannel) },
    { kind: 'water', points: westInlet },
    { kind: 'water', points: mirror(W, H, westInlet) },
    { kind: 'forest', points: deltaForest },
    { kind: 'forest', points: mirror(W, H, deltaForest) },
    { kind: 'forest', points: deltaForest2 },
    { kind: 'forest', points: mirror(W, H, deltaForest2) },
    { kind: 'cliff', points: deltaCliff },
    { kind: 'cliff', points: mirror(W, H, deltaCliff) },
  ],
  // Starts sit on nav-cell centres (CELL = 20), which mirror onto cell centres. A start on a cell
  // edge lands in a different cell from its mirror image, and the two seats stop being mirrors.
  // Close enough that armies meet by turn 3 or so; clear of the inlet and the cliff.
  starts: [
    { x: 550, y: 790 },
    { x: W - 550, y: H - 790 },
  ],
  // Two rifts per side, and one on the bank beside each ford (never on it: buildings block).
  rifts: [
    { x: 420, y: 1420 },
    { x: 760, y: 820 },
    { x: 1020, y: 265 },
    { x: W - 1020, y: H - 265 },
    { x: W - 760, y: H - 820 },
    { x: W - 420, y: H - 1420 },
  ],
};

export const OW_MAPS: Record<string, OwMap> = {
  [RIVER_CROSSING.id]: RIVER_CROSSING,
  [RIVER_DELTA.id]: RIVER_DELTA,
};
