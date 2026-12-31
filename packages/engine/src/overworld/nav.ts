import { dist, distToSegment, pointInPolygon, signedDistToPolygon } from './geometry.ts';
import type { Bridge, OwMap, Stride, UnitDef, Vec } from './types.ts';

/**
 * Pathfinding for continuous space. Players never see a grid: internally we run Dijkstra on a
 * fine navigation grid (CELL world units), then string-pull the result into a few straight
 * segments and price it exactly. Clearance is precomputed per map so any unit radius works.
 */
export const CELL = 20;
const FOREST_COST = 2;
/** Beaches: land within this distance of water. */
export const BEACH_WIDTH = 40;
const BEACH_COST = 1.5;
/** Water stride (Tidecourt): double speed afloat. */
const SWIM_COST = 0.5;

/**
 * How terrain treats a unit's feet: what slows it and what stops it. Most land units pay double in
 * forests and half again on beaches; a faction's stride crosses that terrain at full speed, and a
 * bulky unit can't enter forests at all.
 */
export type Gait = { stride: readonly Stride[]; bulky: boolean; wade?: boolean; landSpeed?: number };
/** No gait: buildings and placement checks (no wading). */
export const FREE_GAIT: Gait = { stride: [], bulky: false };
/** How far a land unit may stand out into the water: right down the beach, feet wet. */
export const WADE = 6;
export const gaitOf = (d: Pick<UnitDef, 'stride' | 'bulky' | 'landSpeed'>): Gait => ({
  stride: d.stride ?? [],
  bulky: !!d.bulky,
  wade: true,
  ...(d.landSpeed ? { landSpeed: d.landSpeed } : {}),
});
const gaitKey = (g: Gait) =>
  `${[...g.stride].sort().join('+')}${g.bulky ? '!' : ''}${g.wade ? '~' : ''}${g.landSpeed ? `/${g.landSpeed}` : ''}`;

/** What cuts holes in each kind: islands in water, clearings in forest. */
const CARVED_BY = { water: 'land', forest: 'clearing' } as const;

/**
 * Signed distance from a point to all the water (or forest) on the map: negative inside, the
 * depth; positive outside, the distance to it. Layered in list order, as the client paints it:
 * each polygon adds to it, and each polygon that cuts holes (land in water, clearings in forest)
 * carves out what came before. So a pond listed after an island sits on the island.
 */
export function terrainDist(map: OwMap, p: Vec, kind: 'water' | 'forest'): number {
  let d = Infinity;
  const cut = CARVED_BY[kind];
  for (const t of map.terrain) {
    if (t.kind === kind) d = Math.min(d, signedDistToPolygon(p, t.points));
    else if (t.kind === cut) d = Math.max(d, -signedDistToPolygon(p, t.points));
  }
  return d;
}

/** Fire won't take this close to water: the sand strip painted along every shore. */
export const FIRE_SHORE = 16;

/** Can fire burn here: dry land off the sand (no fire on water, the shore's sand or bridge decks)? */
export function burnable(map: OwMap, p: Vec): boolean {
  return terrainDist(map, p, 'water') >= FIRE_SHORE;
}

/** Is this point a beach: dry land close to water (bridge decks don't count)? */
export function onBeach(map: OwMap, p: Vec): boolean {
  const d = terrainDist(map, p, 'water');
  return d >= 0 && d < BEACH_WIDTH;
}

/** The movement cost multiplier at a point for this gait. */
export function terrainMult(map: OwMap, p: Vec, g: Gait): number {
  if (inWater(map, p)) return g.stride.includes('water') ? SWIM_COST : 1;
  // A sea beast ashore (the Leviathan) crawls: its land speed scales whatever the ground costs.
  const crawl = g.landSpeed ? 1 / g.landSpeed : 1;
  if (inForest(map, p)) return (g.stride.includes('forest') ? 1 : FOREST_COST) * crawl;
  if (!g.stride.includes('beach') && onBeach(map, p)) return BEACH_COST * crawl;
  return crawl;
}

export type NavField = {
  cols: number;
  rows: number;
  /** Distance from each cell centre to the nearest ground-blocking terrain or map edge (negative inside). */
  clearance: Float32Array;
  /** Movement cost multiplier per cell (forest 2, beach 1.5, unless the gait strides it). */
  mult: Float32Array;
};

const cache = new Map<string, NavField>();

/**
 * How a unit moves on the surface. Ground: land only (water blocks).
 * Naval: water only. Amphibious: land and water. Air is separate (`air: true`): it crosses anything.
 */
export type Domain = 'ground' | 'naval' | 'amphibious';

export function navField(map: OwMap, domain: Domain = 'ground', gait: Gait = FREE_GAIT): NavField {
  const bridges = (map.bridges ?? [])
    .map((b) => `${b.a.x},${b.a.y},${b.b.x},${b.b.y},${b.halfWidth}`)
    .join(';');
  const key = `${map.id}:${map.width}x${map.height}:${map.terrain.length}:${domain}:${gaitKey(gait)}:${bridges}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const cols = Math.ceil(map.width / CELL);
  const rows = Math.ceil(map.height / CELL);
  const clearance = new Float32Array(cols * rows);
  const mult = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = { x: (c + 0.5) * CELL, y: (r + 0.5) * CELL };
      clearance[r * cols + c] = exactClearance(map, p, domain, gait);
      mult[r * cols + c] = terrainMult(map, p, gait);
    }
  }
  const field = { cols, rows, clearance, mult };
  if (cache.size > 64) cache.clear(); // bridges come and go
  cache.set(key, field);
  return field;
}

/**
 * Exact clearance at a point for a movement domain: distance to the nearest thing that blocks it
 * (negative when inside it). For naval units that's the depth inside water: overlapping water
 * polygons count as one body as long as they overlap by more than a hull's width.
 */
export function exactClearance(
  map: OwMap,
  p: Vec,
  domain: Domain = 'ground',
  gait: Gait = FREE_GAIT,
): number {
  const edge = Math.min(p.x, p.y, map.width - p.x, map.height - p.y);
  let d = edge;
  const water = terrainDist(map, p, 'water');
  const depth = -water;
  // Units wade a little: their edge may overlap the water by WADE.
  if (domain === 'ground') d = Math.min(d, water + (gait.wade ? WADE : 0));
  // A bulky unit can't push into the trees.
  if (gait.bulky && domain !== 'naval') d = Math.min(d, terrainDist(map, p, 'forest'));
  if (domain === 'naval') {
    // Ships can't pass under bridges.
    for (const b of map.bridges ?? []) d = Math.min(d, distToSegment(p, b.a, b.b) - b.halfWidth);
    return Math.min(d, depth);
  }
  // On a bridge deck, the room you have is the distance to the deck's edges.
  for (const b of map.bridges ?? []) d = Math.max(d, Math.min(deckClearance(p, b), edge));
  return d;
}

/** Clearance on a bridge deck: distance to its long edges while level with it, else -Infinity. */
function deckClearance(p: Vec, b: Bridge): number {
  const dx = b.b.x - b.a.x;
  const dy = b.b.y - b.a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return -Infinity;
  const t = ((p.x - b.a.x) * dx + (p.y - b.a.y) * dy) / len2;
  if (t < 0 || t > 1) return -Infinity;
  const lateral = Math.abs((p.x - b.a.x) * dy - (p.y - b.a.y) * dx) / Math.sqrt(len2);
  return b.halfWidth - lateral;
}

/** Is the point in water (or forest)? Layered in list order, like `terrainDist`. */
const inKind = (map: OwMap, p: Vec, kind: 'water' | 'forest'): boolean => {
  let inside = false;
  for (const t of map.terrain)
    if (t.kind === kind) inside ||= pointInPolygon(p, t.points);
    else if (t.kind === CARVED_BY[kind] && inside) inside = !pointInPolygon(p, t.points);
  return inside;
};

export const inWater = (map: OwMap, p: Vec): boolean =>
  inKind(map, p, 'water') && !(map.bridges ?? []).some((b) => distToSegment(p, b.a, b.b) <= b.halfWidth);

export const inForest = (map: OwMap, p: Vec): boolean => inKind(map, p, 'forest');

export type Blocker = { pos: Vec; r: number };

export type MoveQuery = {
  from: Vec;
  radius: number;
  air: boolean;
  budget: number;
  /** Bodies that block passage (enemy units). */
  blockers: Blocker[];
  /** Bodies you may pass but not stop on (friendly units). */
  occupants: Blocker[];
  /** Surface movement domain (default ground). Ignored for air. */
  domain?: Domain;
  /** What terrain slows or stops it (default: slowed by forests and beaches). */
  gait?: Gait;
};

/** Can a unit of this radius stand exactly here? */
export function canStand(map: OwMap, q: MoveQuery, p: Vec): boolean {
  if (p.x < q.radius || p.y < q.radius || p.x > map.width - q.radius || p.y > map.height - q.radius)
    return false;
  if (!q.air && exactClearance(map, p, q.domain, q.gait) < q.radius) return false;
  return [...q.blockers, ...q.occupants].every((b) => dist(b.pos, p) >= b.r + q.radius - 0.01);
}

function segmentClear(map: OwMap, q: MoveQuery, a: Vec, b: Vec): boolean {
  if (q.air) return true;
  const len = dist(a, b);
  const steps = Math.max(1, Math.ceil(len / 6));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (exactClearance(map, p, q.domain, q.gait) < q.radius - 0.5) return false;
    if (q.blockers.some((bl) => dist(bl.pos, p) < bl.r + q.radius - 0.5)) return false;
  }
  return true;
}

/** Exact movement cost of a polyline: length times the terrain multiplier. Air ignores terrain. */
export function pathCost(
  map: OwMap,
  path: Vec[],
  air: boolean,
  gait: Gait = FREE_GAIT,
  _domain: Domain = 'ground',
): number {
  let cost = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const len = dist(a, b);
    if (air) {
      cost += len;
      continue;
    }
    const steps = Math.max(1, Math.ceil(len / 5));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      // Ships pay what the nav field charges them too: double speed afloat with a water stride
      // (Tidecourt's), and a ship never stands on a beach or in a forest to pay for one.
      const m = terrainMult(map, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, gait);
      cost += (len / steps) * m;
    }
  }
  return cost;
}

/**
 * The nav cell index along one axis for coordinate `v` (map size `size`, `n` cells). A point
 * exactly on a cell edge goes to the cell on the map-centre side, so a point and its mirror image
 * (size - v) always land in mirrored cells. Plain floor sends both to the same side, which made
 * the two seats of a mirrored map path differently.
 */
export function cellCoord(v: number, size: number, n: number): number {
  const k = v / CELL;
  const c = Number.isInteger(k) && v >= size / 2 ? k - 1 : Math.floor(k);
  return Math.min(n - 1, Math.max(0, c));
}

/** The nav cell index (row-major) of point `p`. */
export const cellIndex = (map: OwMap, p: Vec, cols: number, rows: number): number =>
  cellCoord(p.y, map.height, rows) * cols + cellCoord(p.x, map.width, cols);

export type CostField = { cols: number; rows: number; cost: Float64Array; parent: Int32Array; start: number };

class MinHeap {
  private items: { k: number; v: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(k: number, v: number) {
    const a = this.items;
    a.push({ k, v });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]!.k <= a[i]!.k) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): { k: number; v: number } | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0 && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.k < a[m]!.k) m = l;
        if (r < a.length && a[r]!.k < a[m]!.k) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

const NEIGHBOURS: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Dijkstra from the unit over the nav grid, out to its budget (plus a margin). */
export function costField(map: OwMap, q: MoveQuery): CostField {
  const nav = navField(map, q.domain, q.gait);
  const { cols, rows } = nav;
  const n = cols * rows;
  const cost = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const sc = cellCoord(q.from.x, map.width, cols);
  const sr = cellCoord(q.from.y, map.height, rows);
  const start = sr * cols + sc;
  const limit = q.budget + CELL * 2;
  // Rasterise blocking bodies once, so the search does array lookups only.
  const blocked = new Uint8Array(n);
  if (!q.air) {
    for (let i = 0; i < n; i++) if ((nav.clearance[i] ?? -1) < q.radius) blocked[i] = 1;
    for (const b of q.blockers) {
      const rr = b.r + q.radius;
      const c0 = Math.max(0, Math.floor((b.pos.x - rr) / CELL));
      const c1 = Math.min(cols - 1, Math.floor((b.pos.x + rr) / CELL));
      const r0 = Math.max(0, Math.floor((b.pos.y - rr) / CELL));
      const r1 = Math.min(rows - 1, Math.floor((b.pos.y + rr) / CELL));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const dx = (c + 0.5) * CELL - b.pos.x;
          const dy = (r + 0.5) * CELL - b.pos.y;
          if (dx * dx + dy * dy < rr * rr) blocked[r * cols + c] = 1;
        }
      }
    }
  }
  const passable = (i: number) => blocked[i] === 0;
  const center = { x: (sc + 0.5) * CELL, y: (sr + 0.5) * CELL };
  cost[start] = dist(q.from, center) * (q.air ? 1 : (nav.mult[start] ?? 1));
  const heap = new MinHeap();
  heap.push(cost[start]!, start);
  while (heap.size > 0) {
    const top = heap.pop()!;
    if (top.k > (cost[top.v] ?? Infinity) || top.k > limit) continue;
    const c = top.v % cols;
    const r = Math.floor(top.v / cols);
    for (const [dc, dr, len] of NEIGHBOURS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const ni = nr * cols + nc;
      if (!passable(ni)) continue;
      // No corner cutting past blocked cells on diagonals.
      if (dc !== 0 && dr !== 0 && (!passable(r * cols + nc) || !passable(nr * cols + c))) continue;
      const m = q.air ? 1 : ((nav.mult[top.v] ?? 1) + (nav.mult[ni] ?? 1)) / 2;
      const nk = top.k + CELL * len * m;
      if (nk < (cost[ni] ?? Infinity)) {
        cost[ni] = nk;
        parent[ni] = top.v;
        heap.push(nk, ni);
      }
    }
  }
  return { cols, rows, cost, parent, start };
}

export type PathResult = { path: Vec[]; cost: number };

/** Shortest legal path to `to` within budget, or null. */
export function findPath(
  map: OwMap,
  q: MoveQuery,
  to: Vec,
  field: CostField = costField(map, q),
): PathResult | null {
  if (!canStand(map, q, to)) return null;
  if (segmentClear(map, q, q.from, to)) {
    const direct = [q.from, to];
    const cost = pathCost(map, direct, q.air, q.gait, q.domain);
    if (cost <= q.budget + 0.5) return { path: direct, cost };
    if (q.air) return null;
  }
  const { cols, rows } = field;
  const tc = cellCoord(to.x, map.width, cols);
  const tr = cellCoord(to.y, map.height, rows);
  // The destination's own cell can be marked blocked even when the exact spot is free: a spot
  // touching another body (as a melee attacker must) sits in a cell whose centre is inside that
  // body's inflated footprint. So finish from the cheapest nearby reachable cell that has a clear
  // straight line to the spot.
  let i = -1;
  let best = Infinity;
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const c = tc + dc;
      const r = tr + dr;
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      const ci = r * cols + c;
      const k = field.cost[ci] ?? Infinity;
      if (!Number.isFinite(k)) continue;
      const centre = { x: (c + 0.5) * CELL, y: (r + 0.5) * CELL };
      const total = k + dist(centre, to);
      if (total >= best) continue;
      if (!(dr === 0 && dc === 0) && !segmentClear(map, q, centre, to)) continue;
      best = total;
      i = ci;
    }
  }
  if (i === -1) return null;
  const cells: Vec[] = [];
  while (i !== -1 && i !== field.start) {
    cells.push({ x: ((i % cols) + 0.5) * CELL, y: (Math.floor(i / cols) + 0.5) * CELL });
    i = field.parent[i] ?? -1;
  }
  if (i === -1) return null;
  const raw = [q.from, ...cells.reverse(), to];
  // String-pull: from each point, jump to the farthest point still in clear line of sight.
  const smooth: Vec[] = [raw[0]!];
  let a = 0;
  while (a < raw.length - 1) {
    let b = raw.length - 1;
    while (b > a + 1 && !segmentClear(map, q, raw[a]!, raw[b]!)) b--;
    smooth.push(raw[b]!);
    a = b;
  }
  const smoothCost = pathCost(map, smooth, q.air, q.gait, q.domain);
  if (smoothCost <= q.budget + 0.5) return { path: smooth, cost: smoothCost };
  const rawCost = pathCost(map, raw, q.air, q.gait, q.domain);
  return rawCost <= q.budget + 0.5 ? { path: raw, cost: rawCost } : null;
}

/**
 * The outline of the reachable area, as line segments (marching squares over the cost field).
 * Lets the client draw a smooth "how far can I go" shape with no visible grid.
 */
export function reachOutline(field: CostField, budget: number): [Vec, Vec][] {
  const { cols, rows, cost } = field;
  const v = (c: number, r: number) => {
    const x = cost[r * cols + c] ?? Infinity;
    return Number.isFinite(x) ? x : budget * 4 + 1000;
  };
  const segs: [Vec, Vec][] = [];
  const lerp = (c1: number, r1: number, c2: number, r2: number): Vec => {
    const a = v(c1, r1);
    const b = v(c2, r2);
    const t = a === b ? 0.5 : Math.max(0, Math.min(1, (budget - a) / (b - a)));
    return { x: (c1 + (c2 - c1) * t + 0.5) * CELL, y: (r1 + (r2 - r1) * t + 0.5) * CELL };
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const tl = v(c, r) <= budget ? 1 : 0;
      const tr = v(c + 1, r) <= budget ? 1 : 0;
      const br = v(c + 1, r + 1) <= budget ? 1 : 0;
      const bl = v(c, r + 1) <= budget ? 1 : 0;
      const idx = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (idx === 0 || idx === 15) continue;
      const top = () => lerp(c, r, c + 1, r);
      const right = () => lerp(c + 1, r, c + 1, r + 1);
      const bottom = () => lerp(c, r + 1, c + 1, r + 1);
      const left = () => lerp(c, r, c, r + 1);
      const add = (p: Vec, q: Vec) => segs.push([p, q]);
      switch (idx) {
        case 1:
        case 14:
          add(left(), bottom());
          break;
        case 2:
        case 13:
          add(bottom(), right());
          break;
        case 3:
        case 12:
          add(left(), right());
          break;
        case 4:
        case 11:
          add(top(), right());
          break;
        case 6:
        case 9:
          add(top(), bottom());
          break;
        case 7:
        case 8:
          add(left(), top());
          break;
        case 5:
          add(left(), top());
          add(bottom(), right());
          break;
        case 10:
          add(top(), right());
          add(left(), bottom());
          break;
      }
    }
  }
  return segs;
}
