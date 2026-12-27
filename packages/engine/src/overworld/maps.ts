import type { OwMap, TerrainPoly, Vec } from './types.ts';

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
    { kind: 'water', points: westPond },
    { kind: 'water', points: mirror(W, H, westPond) },
  ],
  // Starts sit on nav-cell centres (CELL = 20), which mirror onto cell centres. A start on a cell
  // edge lands in a different cell from its mirror image, and the two seats stop being mirrors.
  // Close enough that armies meet by turn 3 or so; clear of the west pond.
  starts: [
    { x: 570, y: 950 },
    { x: W - 570, y: H - 950 },
  ],
  // One rift, at the middle ford: king of the hill.
  rifts: [{ x: W / 2, y: H / 2 }],
};

// Point-symmetric (like the whole map): each corner has its twin at (W - x, H - y).
// The lagoon is split by a causeway (y 760–840) that carries the one rift at the centre.
const northLagoon = poly(1010, 590, 1390, 570, 1468, 760, 932, 760);
const northChannel = poly(1125, 360, 1285, 360, 1290, 740, 1110, 740);
const northMouth = poly(1135, 0, 1275, 0, 1265, 170, 1145, 170);
const westChannel = poly(640, 1060, 1000, 860, 1060, 980, 700, 1190);
const westInlet = poly(470, 1060, 650, 1020, 730, 1180, 600, 1290, 460, 1200);
const deltaForest = poly(560, 300, 760, 260, 830, 420, 700, 520, 560, 450);
const deltaForest2 = poly(1500, 1120, 1680, 1080, 1720, 1240, 1560, 1290);

/**
 * River Delta: a lagoon in the middle, cut in two by a causeway that carries the map's one rift,
 * with channels to the north and south edges and an inlet reaching towards each base. Each half
 * of the lagoon joins one player's inlet. The channels have fords: armies cross there, ships
 * can't. Point-symmetric. Water polygons overlap generously so ships sail across the seams.
 */
export const RIVER_DELTA: OwMap = {
  id: 'river-delta',
  name: 'River Delta',
  width: W,
  height: H,
  terrain: [
    { kind: 'water', points: northLagoon },
    { kind: 'water', points: mirror(W, H, northLagoon) },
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
  ],
  // Starts sit on nav-cell centres (CELL = 20), which mirror onto cell centres. A start on a cell
  // edge lands in a different cell from its mirror image, and the two seats stop being mirrors.
  // Close enough that armies meet by turn 3 or so; clear of the inlet.
  starts: [
    { x: 550, y: 790 },
    { x: W - 550, y: H - 790 },
  ],
  // One rift, on the causeway between the two lagoons: king of the hill.
  rifts: [{ x: W / 2, y: H / 2 }],
};

/** A rough ellipse: `wobble` makes the outline less regular (same shape every time). */
const blob = (cx: number, cy: number, rx: number, ry: number, wobble = 0.06, n = 28): Vec[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    // Even harmonics only, so a blob is point-symmetric about its own centre (fair when centred).
    const k = 1 + wobble * Math.sin(2 * t + cx * 0.01) + wobble * 0.5 * Math.cos(4 * t + cy * 0.01);
    return { x: Math.round(cx + Math.cos(t) * rx * k), y: Math.round(cy + Math.sin(t) * ry * k) };
  });

/** A straight strip `w` wide from a to b: a forest trail (as a clearing). */
const strip = (a: Vec, b: Vec, w: number): Vec[] => {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / l) * (w / 2);
  const ny = ((b.x - a.x) / l) * (w / 2);
  return [
    { x: Math.round(a.x + nx), y: Math.round(a.y + ny) },
    { x: Math.round(b.x + nx), y: Math.round(b.y + ny) },
    { x: Math.round(b.x - nx), y: Math.round(b.y - ny) },
    { x: Math.round(a.x - nx), y: Math.round(a.y - ny) },
  ];
};

/** A band `w` wide along a path, as one polygon (a creek): each joint offset along its mitre. */
const ribbon = (path: Vec[], w: number): Vec[] => {
  const normal = (a: Vec, b: Vec) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
  };
  const side = path.map((p, i) => {
    const n1 = normal(path[Math.max(0, i - 1)]!, path[Math.max(1, i)]!);
    const n2 = normal(path[Math.min(path.length - 2, i)]!, path[Math.min(path.length - 1, i + 1)]!);
    const m = { x: n1.x + n2.x, y: n1.y + n2.y };
    const ml = Math.hypot(m.x, m.y);
    const k = w / 2 / Math.max(0.5, (m.x * n1.x + m.y * n1.y) / ml);
    return { x: (m.x / ml) * k, y: (m.y / ml) * k, p };
  });
  const r = (v: number) => Math.round(v);
  return [
    ...side.map(({ x, y, p }) => ({ x: r(p.x + x), y: r(p.y + y) })),
    ...side.reverse().map(({ x, y, p }) => ({ x: r(p.x - x), y: r(p.y - y) })),
  ];
};

/** A terrain polygon and its point-mirrored twin. */
const pair = (kind: TerrainPoly['kind'], points: Vec[]): TerrainPoly[] => [
  { kind, points },
  { kind, points: mirror(W, H, points) },
];

/**
 * Dry Highlands: no water at all. Ridges of forest break up open ground; two rifts on the
 * flanks and one in the middle. Tidecourt has no harbours or boats here, only its land army.
 */
export const DRY_HIGHLANDS: OwMap = {
  id: 'dry-highlands',
  name: 'Dry Highlands',
  width: W,
  height: H,
  terrain: [
    ...pair('forest', blob(700, 380, 190, 120)),
    ...pair('forest', blob(1000, 1150, 140, 200)),
    ...pair('forest', blob(1180, 560, 120, 150)),
    ...pair('forest', blob(400, 1350, 160, 100)),
  ],
  starts: [
    { x: 510, y: 850 },
    { x: W - 510, y: H - 850 },
  ],
  rifts: [
    { x: W / 2, y: H / 2 },
    { x: 1200, y: 170 },
    { x: 1200, y: H - 170 },
  ],
};

/**
 * Twin Isles: two small islands in open sea, far too far apart to bridge: the war is fought by
 * fliers and ships (and whatever can swim or be ferried). Each island has its own rift.
 */
export const TWIN_ISLES: OwMap = {
  id: 'twin-isles',
  name: 'Twin Isles',
  width: W,
  height: H,
  terrain: [
    { kind: 'water', points: poly(0, 0, W, 0, W, H, 0, H) },
    ...pair('land', blob(520, 800, 330, 420, 0.04)),
    ...pair('forest', blob(470, 500, 90, 70)),
    ...pair('forest', blob(560, 1110, 80, 70)),
  ],
  starts: [
    { x: 410, y: 810 },
    { x: W - 410, y: H - 810 },
  ],
  rifts: [
    { x: 680, y: 620 },
    { x: W - 680, y: H - 620 },
  ],
};

/**
 * Lake Heart: a great lake fills the middle, and the map's one rift sits on an islet at its heart,
 * about 290 from the north and south shores (a bridge reaches). Land runs round the lake.
 */
export const LAKE_HEART: OwMap = {
  id: 'lake-heart',
  name: 'Lake Heart',
  width: W,
  height: H,
  terrain: [
    { kind: 'water', points: blob(W / 2, H / 2, 700, 400, 0.03, 36) },
    { kind: 'land', points: blob(W / 2, H / 2, 110, 110, 0.02, 16) },
    ...pair('forest', blob(800, 170, 220, 90)),
    ...pair('forest', blob(250, 400, 120, 140)),
    ...pair('forest', blob(1700, 230, 160, 80)),
  ],
  starts: [
    { x: 290, y: 870 },
    { x: W - 290, y: H - 870 },
  ],
  rifts: [{ x: W / 2, y: H / 2 }],
};

// Deepwood's clearings: a home clearing each, one in the middle with the rift, and a lake glade on
// each side. Trails join them (Brutes can't go through the trees).
const homeGlade = { x: 450, y: 810 };
const lakeGlade = { x: 950, y: 330 };
const sideGlade = { x: 820, y: 1260 };
const mid = { x: W / 2, y: H / 2 };

// A creek winding down from the north edge into the lake glade's lake (and its twin from the south).
const creekPath = [
  { x: 1330, y: 0 },
  { x: 1290, y: 90 },
  { x: 1190, y: 150 },
  { x: 1120, y: 250 },
  { x: 1030, y: 300 },
];
const creek = ribbon(creekPath, 34);

/**
 * Deepwood: forest everywhere but for a few clearings, two with lakes, joined by trails. Two small
 * ponds sit in the trees, and a thin creek feeds each lake glade.
 */
export const DEEPWOOD: OwMap = {
  id: 'deepwood',
  name: 'Deepwood',
  width: W,
  height: H,
  terrain: [
    { kind: 'forest', points: poly(0, 0, W, 0, W, H, 0, H) },
    { kind: 'clearing', points: blob(mid.x, mid.y, 200, 170) },
    ...pair('clearing', blob(homeGlade.x, homeGlade.y, 290, 260)),
    ...pair('clearing', blob(lakeGlade.x, lakeGlade.y, 260, 200)),
    ...pair('clearing', blob(sideGlade.x, sideGlade.y, 170, 140)),
    ...pair('clearing', strip(homeGlade, lakeGlade, 80)),
    ...pair('clearing', strip(homeGlade, sideGlade, 80)),
    ...pair('clearing', strip(lakeGlade, mid, 80)),
    ...pair('clearing', strip(sideGlade, mid, 80)),
    ...pair('water', blob(lakeGlade.x + 40, lakeGlade.y - 10, 130, 90, 0.05)),
    ...pair('water', blob(620, 230, 70, 50, 0.08)),
    ...pair('water', creek),
  ],
  starts: [
    { x: 410, y: 810 },
    { x: W - 410, y: H - 810 },
  ],
  rifts: [mid, { x: sideGlade.x, y: sideGlade.y }, { x: W - sideGlade.x, y: H - sideGlade.y }],
};

export const OW_MAPS: Record<string, OwMap> = {
  [RIVER_CROSSING.id]: RIVER_CROSSING,
  [RIVER_DELTA.id]: RIVER_DELTA,
  [DRY_HIGHLANDS.id]: DRY_HIGHLANDS,
  [TWIN_ISLES.id]: TWIN_ISLES,
  [LAKE_HEART.id]: LAKE_HEART,
  [DEEPWOOD.id]: DEEPWOOD,
};
