import { DEMON_UNIT_ID } from './roster.ts';
import { nextFloat, nextInt, seedRng } from '../rng.ts';
import { dist, distToSegment, roundVec } from './geometry.ts';
import { RIVER_CROSSING } from './maps.ts';
import {
  gaitOf,
  CELL,
  type CostField,
  costField,
  exactClearance,
  findPath,
  inForest,
  canStand,
  cellIndex,
  inWater,
  type MoveQuery,
  pathCost,
  type PathResult,
  terrainDist,
  burnable,
} from './nav.ts';
import { BUILDING_DEFS, factionOf, UNIT_DEFS } from '../factions/index.ts';
import {
  DAMAGE_TABLE,
  FORTIFY_FACTOR,
  RETALIATION_FACTOR,
  HALL_REBUILD,
  SKIRMISH_ARMY,
  SPLASH_FACTOR,
  SPLASH_RADIUS,
} from './roster.ts';
import type {
  ArmorType,
  Keyword,
  BuildingDef,
  OwApplyResult,
  OwBuilding,
  OwCommand,
  OwEvent,
  OwMap,
  OwState,
  OwUnit,
  UnitDef,
  Vec,
} from './types.ts';

export const unitDef = (u: Pick<OwUnit, 'defId'> & { embarked?: boolean | undefined }): UnitDef => {
  const d = UNIT_DEFS[u.defId];
  if (!d) throw new Error(`unknown unit def ${u.defId}`);
  return u.embarked ? afloatDef(d) : d;
};

/** Embarking: the mana it costs to take to the water, and how far a boat sails in a turn. */
export const EMBARK_COST = 1;
/** What it costs this unit to embark (1 mana; some cheap units, like Thralls, embark free). */
export const embarkCostOf = (d: UnitDef): number => d.embarkCost ?? EMBARK_COST;
export const EMBARK_MOVE = 200;
/** How far (edge to edge) a unit may be from where it takes to the water, or comes ashore. */
export const EMBARK_REACH = 24;
/** Traits a unit leaves on land when it embarks: digging in, hiding in trees, rites and foraging. */
const ASHORE_ONLY: Keyword[] = ['fortify', 'camouflage', 'forage', 'rite'];

const afloat = new WeakMap<UnitDef, UnitDef>();
/**
 * A land unit afloat in its boat: it sails (water only) at a fixed speed behind a heavy hull, and
 * keeps its weapons, but leaves behind what only works on land (fortifying, camouflage, calling
 * up units, rites and foraging).
 */
export function afloatDef(d: UnitDef): UnitDef {
  let a = afloat.get(d);
  if (!a) {
    a = {
      ...d,
      domain: 'naval',
      move: EMBARK_MOVE,
      armor: 'heavy',
      stride: [],
      bulky: false,
      trains: [],
      keywords: d.keywords.filter((k) => !ASHORE_ONLY.includes(k)),
    };
    afloat.set(d, a);
  }
  return a;
}

export const buildingDef = (b: Pick<OwBuilding, 'defId'>): BuildingDef => {
  const d = BUILDING_DEFS[b.defId];
  if (!d) throw new Error(`unknown building def ${b.defId}`);
  return d;
};

/** Burn zones (Pyromancers): radius, damage per turn ended inside, and owner turns they last. */
/** A fire's typical radius. Each one rolls its own, BURN_RADIUS ± BURN_RADIUS_SPREAD. */
export const BURN_RADIUS = 45;
export const BURN_RADIUS_SPREAD = 11;
/** Fire is unruly: it catches up to this far from where it was aimed, in a random direction. */
export const BURN_SCATTER = 30;
/** The farthest a fire can reach from its aim point: keep your own units beyond this. */
export const BURN_REACH = BURN_RADIUS + BURN_RADIUS_SPREAD + BURN_SCATTER;
export const BURN_DAMAGE = 2;
export const BURN_TURNS = 2;
/** Fire (Burn attacks and burning ground) does this much more to flammable things: Treewalkers, bridges. */
export const FIRE_MULT = 2;

/** How far from a builder's edge it can lay a foundation's edge. */
export const BUILD_REACH = 50;
/** A rift-site building snaps to a rift within this distance of where you tap. */
export const RIFT_SNAP = 40;

function baseState(seed: string, map: OwMap, playerOrder: string[]): OwState {
  return {
    version: 0,
    seed,
    rng: seedRng(seed),
    // A per-game copy: bridges are added to and removed from it during play.
    map: JSON.parse(JSON.stringify(map)) as OwMap,
    turn: 1,
    status: 'playing',
    winner: null,
    playerOrder,
    activePlayer: playerOrder[0] ?? 'p1',
    units: {},
    buildings: {},
    mana: Object.fromEntries(playerOrder.map((p) => [p, 0])),
    factions: Object.fromEntries(playerOrder.map((p) => [p, 'generic'])),
    burns: [],
    nextId: 1,
  };
}

/** Put a unit on the map (scenarios: tutorials and tests). */
export function addOwUnit(s: OwState, owner: string, defId: string, pos: Vec): OwUnit {
  return addUnit(s, owner, defId, pos);
}

function addUnit(s: OwState, owner: string, defId: string, pos: Vec, fresh = false): OwUnit {
  const d = UNIT_DEFS[defId]!;
  const id = `o${s.nextId++}`;
  const u: OwUnit = {
    id,
    owner,
    defId,
    pos: roundVec(pos),
    hp: d.hp,
    movesLeft: fresh ? 0 : d.move,
    hasAttacked: fresh,
    movedThisTurn: fresh,
    fortified: false,
  };
  s.units[id] = u;
  return u;
}

function addBuilding(s: OwState, owner: string, defId: string, pos: Vec, remaining: number): OwBuilding {
  const d = BUILDING_DEFS[defId]!;
  const id = `b${s.nextId++}`;
  const b: OwBuilding = { id, owner, defId, pos: roundVec(pos), hp: d.hp, remaining, trainedThisTurn: false };
  s.buildings[id] = b;
  return b;
}

const seatFacing = (map: OwMap, start: Vec) => (start.x < map.width / 2 ? 1 : -1);

/** Home terrain laid at a water or forest faction's start: a pond (Tidecourt), a wood (Thornwild). */
export const HOME_POND = { rx: 70, ry: 60 };
export const HOME_WOOD = { rx: 120, ry: 100 };

/**
 * Every side starts at its map start, the same distance from the enemy. A faction that lives in
 * water or forest brings its home with it: a pond or a wood is laid at its start (on top of
 * whatever is there). The map gets a new id (e.g. `lake-heart~w1`), so nothing cached for the
 * plain map is reused.
 */
export function withHomeTerrain(map: OwMap, players: string[], factions?: Record<string, string>): OwMap {
  const extra: OwMap['terrain'] = [];
  const tags: string[] = [];
  players.forEach((owner, seat) => {
    const start = map.starts[seat];
    const home = factionOf(factions?.[owner]).start.home ?? 'land';
    if (!start || home === 'land') return;
    const { rx, ry } = home === 'water' ? HOME_POND : HOME_WOOD;
    const f = seatFacing(map, start);
    // A slightly uneven ellipse, the same shape for both seats (turned half round for the second).
    const points = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      const k = 1 + 0.06 * Math.sin(a * 3) + 0.04 * Math.cos(a * 5);
      return {
        x: Math.round(start.x + f * rx * k * Math.cos(a)),
        y: Math.round(start.y + f * ry * k * Math.sin(a)),
      };
    });
    extra.push({ kind: home, points });
    tags.push(`${home === 'water' ? 'w' : 'f'}${seat + 1}`);
  });
  if (extra.length === 0) return map;
  return { ...map, id: `${map.id}~${tags.join('')}`, terrain: [...map.terrain, ...extra] };
}

/** M2: armies only, no economy. */
export function newSkirmish(opts: { seed: string; map?: OwMap; players?: string[] }): OwState {
  const map = opts.map ?? RIVER_CROSSING;
  const s = baseState(opts.seed, map, opts.players ?? ['p1', 'p2']);
  s.playerOrder.forEach((owner, seat) => {
    const start = map.starts[seat];
    if (!start) return;
    const f = seatFacing(map, start);
    for (const slot of SKIRMISH_ARMY)
      addUnit(s, owner, slot.defId, { x: start.x + slot.dx * f, y: start.y + slot.dy * f });
  });
  return s;
}

/** M3: a Hall, a builder and a small force each, plus starting mana. */
export function newMatchOverworld(opts: {
  seed: string;
  map?: OwMap;
  players?: string[];
  /** Faction per player (default: the generic mirror roster). */
  factions?: Record<string, string>;
}): OwState {
  const players = opts.players ?? ['p1', 'p2'];
  const map = withHomeTerrain(opts.map ?? RIVER_CROSSING, players, opts.factions);
  const s = baseState(opts.seed, map, players);
  s.playerOrder.forEach((owner, seat) => {
    const start = map.starts[seat];
    if (!start) return;
    const faction = factionOf(opts.factions?.[owner]);
    s.factions[owner] = faction.id;
    const f = seatFacing(map, start);
    const home = faction.start.home ?? 'land';
    // Camouflaged fighters (Treewalkers) start hidden somewhere in the woods: a random spot, the
    // same for both seats (mirrored), so neither side is favoured.
    let ambushes = 0;
    // Tidecourt gathers in the nearest lake, Thornwild in the nearest forest; others at the start.
    const origin = home === 'land' ? start : (homeOrigin(s, start, home) ?? start);
    const at = (dx: number, dy: number) => ({ x: origin.x + dx * f, y: origin.y + dy * f });
    const hall = faction.start.hall;
    if (hall) {
      const want = at(hall.dx, hall.dy);
      const r = BUILDING_DEFS[hall.defId]?.radius ?? 30;
      const spot =
        home === 'land'
          ? want
          : (homeSpot(s, start, want, r, (p) => exactClearance(s.map, p, 'ground') >= r + 4) ?? want);
      addBuilding(s, owner, hall.defId, spot, 0);
    }
    const put = (defId: string, want: Vec, forest: Vec | null = null, anyGround = false) => {
      const d = UNIT_DEFS[defId]!;
      let pos = forest ?? want;
      if (!forest && (home !== 'land' || anyGround)) {
        // (Troops stand on land by home, even swimmers: open water may be out in mid-map.)
        const afloat = home === 'water' && d.domain !== 'ground' && !anyGround;
        const ok = (p: Vec) =>
          d.air ||
          (afloat
            ? exactClearance(s.map, p, 'naval') >= d.radius + 2
            : exactClearance(s.map, p, 'ground') >= d.radius + 2 &&
              (home !== 'forest' || anyGround || inForest(s.map, p)));
        pos = homeSpot(s, start, want, d.radius, ok) ?? want;
      }
      addUnit(s, owner, defId, pos);
    };
    // The Sovereign and the Builder (or Elder), where the faction puts them...
    for (const slot of faction.start.army)
      put(slot.defId, at(slot.dx, slot.dy), slot.forest ? forestStart(s, start, slot.defId) : null);
    // ...then its skirmish army, in ranks of five in front. Army, mana, Builder and Hall come to 36
    // for every side (the Hall at its rebuild price; having no buildings, like Thornwild, counts as one).
    const army = faction.start.battle ?? [];
    // A screen that leads the list and needs more than one rank (Cinder's Thralls) fills its ranks
    // evenly and alone, so nothing behind it stands level with it.
    let lead = 0;
    while (lead < army.length && army[lead] === army[0]) lead++;
    const screenRanks = lead > 5 ? Math.ceil(lead / 5) : 0;
    const screenWidth = screenRanks ? Math.ceil(lead / screenRanks) : 5;
    const slot = (i: number): { rank: number; col: number; inRank: number } => {
      if (i < lead && screenRanks) {
        const rank = Math.floor(i / screenWidth);
        return { rank, col: i % screenWidth, inRank: Math.min(screenWidth, lead - rank * screenWidth) };
      }
      const j = screenRanks ? i - lead : i;
      const rank = Math.floor(j / 5);
      const rest = army.length - (screenRanks ? lead : 0);
      return { rank: rank + screenRanks, col: j % 5, inRank: Math.min(5, rest - rank * 5) };
    };
    army.forEach((id, i) => {
      const { rank, col, inRank } = slot(i);
      const hides = UNIT_DEFS[id]!.keywords.includes('camouflage');
      put(
        id,
        at(70 - rank * 45, (col - (inRank - 1) / 2) * 45),
        hides
          ? (ambushStart(s, start, id, `${opts.seed}:ambush:${ambushes++}`) ?? forestStart(s, start, id))
          : null,
        true,
      );
    });
    s.mana[owner] = faction.start.mana;
  });
  return s;
}

/** Maps a battle can be fought on: ones where the armies can walk (or wade) to each other. */
export const BATTLE_MAPS = ['river-crossing', 'river-delta', 'dry-highlands', 'lake-heart', 'deepwood'];

/** Mana each side's army is worth in a battle (a skirmish: armies only, no Hell, no building). */
export const BATTLE_BUDGET = 30;

/**
 * A battle army: the faction's fighters (not builders, ships, carriers or the Sovereign), one of
 * each, cheapest first, round and round until the budget runs out. Costs are the balanced ones,
 * so equal budgets make roughly even armies.
 */
export function battleArmy(factionId: string, budget = BATTLE_BUDGET): string[] {
  const f = factionOf(factionId);
  if (f.start.battle) return [...f.start.battle];
  const fighters = Object.values(f.units)
    .filter((d) => !d.sovereign && !d.builder && d.attack > 0 && d.domain !== 'naval' && d.cost > 0)
    .sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id));
  const out: string[] = [];
  let left = budget;
  for (let added = true; added;) {
    added = false;
    for (const d of fighters)
      if (d.cost <= left) {
        out.push(d.id);
        left -= d.cost;
        added = true;
      }
  }
  return out;
}

/**
 * A battle: each side's Sovereign and a ready-made army (`battleArmy`) at its start, no Hall, no
 * builders, no mana and no rifts. Fighters in ranks facing the enemy, ranged ones behind.
 */
export function newBattleOverworld(opts: {
  seed: string;
  map?: OwMap;
  players?: string[];
  factions?: Record<string, string>;
  budget?: number;
}): OwState {
  const players = opts.players ?? ['p1', 'p2'];
  const map = { ...withHomeTerrain(opts.map ?? RIVER_CROSSING, players, opts.factions), rifts: [] };
  const s = baseState(opts.seed, map, players);
  s.playerOrder.forEach((owner, seat) => {
    const start = map.starts[seat];
    if (!start) return;
    const faction = factionOf(opts.factions?.[owner]);
    s.factions[owner] = faction.id;
    const f = seatFacing(map, start);
    const army = battleArmy(faction.id, opts.budget);
    const ranked = [
      ...army.filter((id) => UNIT_DEFS[id]!.range < 60),
      ...army.filter((id) => UNIT_DEFS[id]!.range >= 60),
    ];
    const sov = Object.values(faction.units).find((d) => d.sovereign);
    const place = (defId: string, depth: number, lane: number) => {
      const d = UNIT_DEFS[defId]!;
      const want = { x: start.x + f * (70 - depth * 50), y: start.y + f * lane * 50 };
      const domain = d.domain ?? 'ground';
      const ok = (p: Vec) => d.air || exactClearance(s.map, p, domain) >= d.radius + 2;
      addUnit(s, owner, defId, homeSpot(s, start, want, d.radius, ok) ?? want);
    };
    const perRank = 5;
    ranked.forEach((id, i) => {
      const rank = Math.floor(i / perRank);
      const inRank = Math.min(perRank, ranked.length - rank * perRank);
      place(id, rank, (i % perRank) - (inRank - 1) / 2);
    });
    if (sov) place(sov.id, Math.ceil(ranked.length / perRank) + 0.5, 0);
    s.mana[owner] = 0;
  });
  return s;
}

/** This seat's half of a point-symmetric map. */
const ownHalf = (s: OwState, start: Vec) => {
  const enemy = { x: s.map.width - start.x, y: s.map.height - start.y };
  return (p: Vec) => dist(p, start) < dist(p, enemy);
};

/** Where a water or forest faction gathers: the nearest roomy lake or forest point on its half. */
function homeOrigin(s: OwState, start: Vec, home: 'water' | 'forest'): Vec | null {
  const ok =
    home === 'water'
      ? (p: Vec) => exactClearance(s.map, p, 'naval') >= 50
      : (p: Vec) => inForest(s.map, p) && exactClearance(s.map, p, 'ground') >= 30;
  return homeSpot(s, start, start, 0, ok);
}

/**
 * The free spot nearest `want` on this seat's half where `ok` holds, scanning nav cell centres (so
 * mirrored seats get mirrored spots). Clear of units and buildings by `r`. Null if none.
 */
function homeSpot(s: OwState, start: Vec, want: Vec, r: number, ok: (p: Vec) => boolean): Vec | null {
  const mine = ownHalf(s, start);
  // Ties go the same way for both seats: measured in the seat's own (mirrored) frame.
  const f = seatFacing(s.map, start);
  const tie = (p: Vec) => (p.x - start.x) * f * 10000 + (p.y - start.y) * f;
  let best: Vec | null = null;
  let bestD = Infinity;
  for (let y = CELL / 2; y < s.map.height; y += CELL)
    for (let x = CELL / 2; x < s.map.width; x += CELL) {
      const p = { x, y };
      const d = Math.round(dist(p, want) * 1000) / 1000;
      if (d > bestD || (d === bestD && best && tie(p) >= tie(best)) || !mine(p) || !ok(p)) continue;
      if (Object.values(s.units).some((u) => dist(u.pos, p) < unitDef(u).radius + r + 4)) continue;
      if (Object.values(s.buildings).some((b) => dist(b.pos, p) < buildingDef(b).radius + r + 4)) continue;
      best = p;
      bestD = d;
    }
  return best;
}

/**
 * A start spot in the forest on this seat's half that's nearest the enemy (Thornwild's Treewalker
 * starts there). Mirrored maps give mirrored spots. Null if the half has no usable forest.
 */
/**
 * A camouflaged unit's starting hide: a random wooded spot on its side of the map, away from the
 * home wood and not too far forward. Mirrored seats draw the same spot (same seed, cells ordered
 * in each seat's own frame). Null if there's no such wood.
 */
function ambushStart(s: OwState, start: Vec, defId: string, seed: string): Vec | null {
  const d = UNIT_DEFS[defId];
  if (!d) return null;
  const mine = ownHalf(s, start);
  const f = seatFacing(s.map, start);
  const spots: Vec[] = [];
  for (let y = CELL / 2; y < s.map.height; y += CELL)
    for (let x = CELL / 2; x < s.map.width; x += CELL) {
      const p = { x, y };
      const r = dist(p, start);
      if (r < HOME_WOOD.rx + 40 || r > AMBUSH_RANGE || !mine(p) || !inForest(s.map, p)) continue;
      if (exactClearance(s.map, p) < d.radius + 2) continue;
      spots.push(p);
    }
  if (spots.length === 0) return null;
  // Ordered in the seat's own frame, so index k is the mirror of the other seat's index k.
  spots.sort((a, b) => (a.x - b.x) * f || (a.y - b.y) * f);
  const pick = spots[nextInt(seedRng(seed), spots.length)]!;
  return homeSpot(
    s,
    start,
    pick,
    d.radius,
    (p) => inForest(s.map, p) && exactClearance(s.map, p) >= d.radius + 2,
  );
}
/** How far from its start a camouflaged unit may begin hidden. */
const AMBUSH_RANGE = 600;

function forestStart(s: OwState, start: Vec, defId: string): Vec | null {
  const d = UNIT_DEFS[defId];
  if (!d) return null;
  const { width: W, height: H } = s.map;
  const enemy = { x: W - start.x, y: H - start.y };
  const mine = (p: Vec) => dist(p, start) < dist(p, enemy);
  let best: Vec | null = null;
  // Cell centres only, so the spot and its mirror image are both on the grid.
  for (let y = CELL / 2; y < H; y += CELL) {
    for (let x = CELL / 2; x < W; x += CELL) {
      const p = { x, y };
      if (!mine(p) || !inForest(s.map, p) || exactClearance(s.map, p) < d.radius + 2) continue;
      if (Object.values(s.units).some((u) => dist(u.pos, p) < unitDef(u).radius + d.radius + 4)) continue;
      if (!best || dist(p, enemy) < dist(best, enemy)) best = p;
    }
  }
  return best;
}

export const cloneOwState = (s: OwState): OwState => JSON.parse(JSON.stringify(s)) as OwState;

/** Movement query for a unit: enemies and buildings block; friends can be passed but not stopped on. */
export function moveQuery(s: OwState, u: OwUnit, budget = u.movesLeft): MoveQuery {
  const d = unitDef(u);
  const others = Object.values(s.units).filter((o) => o.id !== u.id);
  const body = (o: OwUnit) => ({ pos: o.pos, r: unitDef(o).radius });
  // Fliers and ground units share no space: air passes over everything and only avoids other fliers at rest.
  const sameLayer = others.filter((o) => unitDef(o).air === d.air);
  const structures = d.air
    ? []
    : Object.values(s.buildings)
        .filter((b) => !b.span)
        .map((b) => ({ pos: b.pos, r: buildingDef(b).radius }));
  return {
    from: u.pos,
    radius: d.radius,
    air: d.air,
    domain: d.domain ?? 'ground',
    gait: gaitOf(d),
    budget,
    blockers: d.air ? [] : [...sameLayer.filter((o) => o.owner !== u.owner).map(body), ...structures],
    occupants: d.air ? sameLayer.map(body) : sameLayer.filter((o) => o.owner === u.owner).map(body),
  };
}

export const canActOw = (s: OwState, u: OwUnit) => s.status === 'playing' && u.owner === s.activePlayer;

export function unitCostField(s: OwState, u: OwUnit): CostField {
  return costField(s.map, moveQuery(s, u));
}

export function planMove(s: OwState, u: OwUnit, to: Vec, field?: CostField): PathResult | null {
  if (!canActOw(s, u) || u.movesLeft <= 0) return null;
  return findPath(s.map, moveQuery(s, u), to, field);
}

/** Anything that can be attacked: a unit or a building, seen through one lens. */
export type Target = {
  id: string;
  owner: string;
  pos: Vec;
  radius: number;
  hp: number;
  armor: ArmorType;
  fortified: boolean;
  building: boolean;
  /** Flat damage it shrugs off per hit (Thornwild in a forest). */
  guard?: number;
  /** Bridges: distances are measured to the deck, not its middle. */
  span?: { a: Vec; b: Vec };
  /** Fire (Burn attacks and burning ground) does double damage to it: Treewalkers and bridges. */
  flammable?: boolean;
  /** On the water: a ship, a sea beast or an embarked unit (some attackers hit these harder). */
  naval?: boolean;
};

/** The flat damage a player's ground unit here shrugs off (their faction's forestGuard, in a forest). */
export function forestGuardAt(s: OwState, owner: string, pos: Vec): number {
  const g = factionOf(s.factions?.[owner]).forestGuard;
  return g > 0 && inForest(s.map, pos) ? g : 0;
}

export function targetOf(s: OwState, id: string): Target | null {
  const u = s.units[id];
  if (u) {
    const d = unitDef(u);
    return {
      id,
      owner: u.owner,
      pos: u.pos,
      radius: d.radius,
      hp: u.hp,
      armor: d.armor,
      fortified: u.fortified && d.keywords.includes('fortify'),
      building: false,
      guard: d.air ? 0 : forestGuardAt(s, u.owner, u.pos),
      flammable: d.keywords.includes('flammable'),
      // A sea beast that crawls ashore (the Leviathan) is a ship only while it's in the water.
      naval: d.domain === 'naval' || (!!d.landSpeed && inWater(s.map, u.pos)),
    };
  }
  const b = s.buildings[id];
  if (b) {
    const d = buildingDef(b);
    return {
      id,
      owner: b.owner,
      pos: b.pos,
      radius: d.radius,
      hp: b.hp,
      armor: 'structure',
      fortified: false,
      building: true,
      flammable: !!d.bridge,
      ...(b.span ? { span: b.span, radius: BRIDGE_HALF_WIDTH } : {}),
    };
  }
  return null;
}

const allTargets = (s: OwState): Target[] =>
  [...Object.keys(s.units), ...Object.keys(s.buildings)].map((id) => targetOf(s, id)!).filter(Boolean);

/** Edge-to-edge distance between a unit and a target. */
export const gap = (a: OwUnit, b: Target | OwUnit): number => {
  const rb = 'radius' in b ? b.radius : unitDef(b).radius;
  if ('span' in b && b.span) return distToSegment(a.pos, b.span.a, b.span.b) - unitDef(a).radius - rb;
  return dist(a.pos, b.pos) - unitDef(a).radius - rb;
};

/**
 * An attacker's damage multiplier against an armor: the attack type's, or its own against fliers
 * (flak) or against anything on the water (`naval`).
 */
export const damageMult = (attacker: UnitDef, armor: ArmorType, naval = false): number =>
  armor === 'air' && attacker.vsAir !== undefined
    ? attacker.vsAir
    : naval && attacker.vsNaval !== undefined
      ? attacker.vsNaval
      : DAMAGE_TABLE[attacker.attackType][armor];

export const canHit = (attacker: UnitDef, armor: ArmorType, naval = false): boolean =>
  damageMult(attacker, armor, naval) > 0;

export function inRange(a: OwUnit, b: Target): boolean {
  return gap(a, b) <= unitDef(a).range + 0.01;
}

/**
 * Your own ground units inside a fire lit here (it burns everyone on the ground, friend or foe):
 * what to warn about before setting it.
 */
export function friendsInFire(s: OwState, owner: string, at: Vec, except?: string): OwUnit[] {
  return Object.values(s.units).filter(
    (u) =>
      u.owner === owner &&
      u.id !== except &&
      !unitDef(u).air &&
      dist(u.pos, at) <= BURN_REACH + unitDef(u).radius,
  );
}

/** Set the ground alight: a burn zone that hurts every ground unit in it, friend or foe (and enemy bridges), for a while. */
function light(s: OwState, owner: string, at: Vec, events: OwEvent[]) {
  // Fire doesn't land quite where it's aimed, or burn quite as wide as you'd think.
  const angle = nextFloat(s.rng) * Math.PI * 2;
  const off = nextFloat(s.rng) * BURN_SCATTER;
  const burn = {
    id: `f${s.nextId++}`,
    owner,
    pos: roundVec({ x: at.x + Math.cos(angle) * off, y: at.y + Math.sin(angle) * off }),
    r: BURN_RADIUS - BURN_RADIUS_SPREAD + nextInt(s.rng, BURN_RADIUS_SPREAD * 2 + 1),
    damage: BURN_DAMAGE,
    turnsLeft: BURN_TURNS,
  };
  s.burns = [...(s.burns ?? []), burn];
  events.push({ t: 'burnStarted', burnId: burn.id, pos: burn.pos, owner });
}

/** Why this unit can't set the ground at `pos` alight, or null. Burn units only; it's their attack. */
export function canScorch(s: OwState, u: OwUnit, pos: Vec): string | null {
  if (!canActOw(s, u)) return 'not your unit';
  const d = unitDef(u);
  if (!d.keywords.includes('burn')) return `${d.name} can't set fires`;
  if (u.hasAttacked) return 'already attacked this turn';
  if (pos.x < 0 || pos.y < 0 || pos.x > s.map.width || pos.y > s.map.height) return 'off the map';
  if (dist(u.pos, pos) > d.range + d.radius) return 'out of range';
  return null;
}

/** Damage unit `a` deals to target `b`, before any retaliation. Deterministic. */
export function damage(a: OwUnit, b: Target, factor = 1): number {
  const mult = damageMult(unitDef(a), b.armor, b.naval);
  if (mult <= 0) return 0;
  const fort = b.fortified ? FORTIFY_FACTOR : 1;
  const fire = b.flammable && unitDef(a).keywords.includes('burn') ? FIRE_MULT : 1;
  const siege = b.armor === 'structure' ? (unitDef(a).vsBuildings ?? 1) : 1;
  return Math.max(1, Math.round(unitDef(a).attack * mult * fort * factor * fire * siege) - (b.guard ?? 0));
}

export type AttackPreview = {
  damage: number;
  kills: boolean;
  retaliation: number;
  attackerDies: boolean;
  splash: number;
};

export function previewAttack(s: OwState, a: OwUnit, targetId: string): AttackPreview | null {
  const b = targetOf(s, targetId);
  if (!b) return null;
  const dmg = damage(a, b);
  const kills = dmg >= b.hp;
  const bu = s.units[targetId];
  let ret = 0;
  if (bu && !kills) {
    const db = unitDef(bu);
    const aTarget = targetOf(s, a.id)!;
    // Ambush, or Camouflage attacking from a forest: the target never sees it coming.
    const ambush = unitDef(a).keywords.includes('ambush') || camouflaged(s, a);
    if (
      !ambush &&
      !db.keywords.includes('stiff') &&
      canHit(db, aTarget.armor) &&
      gap(bu, aTarget) <= db.range + 0.01
    ) {
      ret = damage(bu, aTarget, RETALIATION_FACTOR);
      // Swarm: a strike back at one of the horde deals at most 1.
      if (unitDef(a).keywords.includes('swarm')) ret = Math.min(ret, 1);
    }
  }
  const splash = unitDef(a).keywords.includes('splash') ? splashTargets(s, a, b).length : 0;
  return { damage: dmg, kills, retaliation: ret, attackerDies: ret >= a.hp, splash };
}

function splashTargets(s: OwState, a: OwUnit, target: Target): Target[] {
  const d = unitDef(a);
  return allTargets(s).filter(
    (o) =>
      o.id !== target.id &&
      o.owner !== a.owner &&
      canHit(d, o.armor) &&
      dist(o.pos, target.pos) - o.radius <= SPLASH_RADIUS,
  );
}

/**
 * Where `u` can move this turn to have `targetId` in range: the cheapest reachable spot, or null.
 * Ranged units look first at the edge of their range, so they don't walk into melee.
 */
export function approachSpot(s: OwState, u: OwUnit, targetId: string, field?: CostField): Vec | null {
  const t = targetOf(s, targetId);
  if (!t || t.owner === u.owner || !canActOw(s, u) || u.hasAttacked || u.movesLeft <= 0) return null;
  const d = unitDef(u);
  if (!canHit(d, t.armor)) return null;
  if (inRange(u, t)) return null; // nothing to do: just attack
  const f = field ?? unitCostField(s, u);
  const centres = t.span
    ? [0, 0.25, 0.5, 0.75, 1].map((k) => ({
        x: t.span!.a.x + (t.span!.b.x - t.span!.a.x) * k,
        y: t.span!.a.y + (t.span!.b.y - t.span!.a.y) * k,
      }))
    : [t.pos];
  const gaps = d.range > 12 ? [d.range - 2, d.range * 0.6, d.range * 0.25] : [d.range / 2];
  for (const g of gaps) {
    let best: { pos: Vec; cost: number } | null = null;
    for (const c of centres) {
      const r = t.radius + d.radius + g;
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * Math.PI * 2;
        const p = roundVec({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
        if (!inRange({ ...u, pos: p }, t) || !visibleTo(s, { ...u, pos: p }, t)) continue;
        const plan = planMove(s, u, p, f);
        if (plan && (!best || plan.cost < best.cost)) best = { pos: p, cost: plan.cost };
      }
    }
    if (best) return best.pos;
  }
  return null;
}

/** Camouflage: a unit with the keyword, standing in a forest, can only be attacked from close by. */
export const CAMO_REVEAL = 80;
export const camouflaged = (s: OwState, u: OwUnit): boolean =>
  unitDef(u).keywords.includes('camouflage') && inForest(s.map, u.pos);

/**
 * Is this unit hidden from `viewer`? A camouflaged unit in a forest can't be seen by its enemies
 * until one of their units comes within CAMO_REVEAL, it strikes (an ambush gives it away until it
 * next moves), or it leaves the trees.
 */
export function hiddenFrom(s: OwState, u: OwUnit, viewer: string | null): boolean {
  if (!viewer || u.owner === viewer || u.revealed || !camouflaged(s, u)) return false;
  return !Object.values(s.units).some((o) => o.owner === viewer && gap(o, targetOf(s, u.id)!) <= CAMO_REVEAL);
}

/** The Overworld as `viewer` sees it: hidden camouflaged enemies are left out. */
export function seenBy(s: OwState, viewer: string | null): OwState {
  const units = Object.fromEntries(Object.entries(s.units).filter(([, u]) => !hiddenFrom(s, u, viewer)));
  return Object.keys(units).length === Object.keys(s.units).length ? s : { ...s, units };
}

/** Can `a` attack `t` from where it stands (ignoring range)? A camouflaged unit only shows up close. */
const visibleTo = (s: OwState, a: OwUnit, t: Target): boolean => {
  const tu = s.units[t.id];
  return !tu || !camouflaged(s, tu) || gap(a, t) <= CAMO_REVEAL;
};

export function attackableTargets(s: OwState, u: OwUnit): Target[] {
  if (!canActOw(s, u) || u.hasAttacked) return [];
  const d = unitDef(u);
  if (d.attack <= 0) return []; // unarmed (a Fishing Boat)
  return allTargets(s).filter(
    (o) => o.owner !== u.owner && canHit(d, o.armor) && inRange(u, o) && visibleTo(s, u, o),
  );
}

/** Heal: an action that restores HP to wounded friendly units around the healer (not itself). */
export const HEAL_RADIUS = 110;
export const HEAL_AMOUNT = 4;
/** Convert: take an enemy unit (not a Sovereign) that's down to this share of its HP. */
export const CONVERT_THRESHOLD = 0.4;

export function healTargets(s: OwState, u: OwUnit): OwUnit[] {
  if (!canActOw(s, u) || u.hasAttacked || !unitDef(u).keywords.includes('heal')) return [];
  return Object.values(s.units).filter(
    (o) =>
      o.id !== u.id &&
      o.owner === u.owner &&
      o.hp < unitDef(o).hp &&
      dist(o.pos, u.pos) - unitDef(o).radius <= HEAL_RADIUS,
  );
}

export function convertTargets(s: OwState, u: OwUnit): OwUnit[] {
  if (!canActOw(s, u) || u.hasAttacked || !unitDef(u).keywords.includes('convert')) return [];
  return Object.values(s.units).filter((o) => {
    const d = unitDef(o);
    return (
      o.owner !== u.owner &&
      !d.sovereign &&
      o.hp <= d.hp * CONVERT_THRESHOLD &&
      gap(u, o) <= unitDef(u).range + 0.01
    );
  });
}

/** Coastal buildings need water deep enough for a ship within a short way of their edge. */
export function isCoastal(map: OwMap, pos: Vec, r: number): boolean {
  for (const ring of [r + 24, r + 48]) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      if (
        exactClearance(map, { x: pos.x + ring * Math.cos(a), y: pos.y + ring * Math.sin(a) }, 'naval') >= 16
      )
        return true;
    }
  }
  return false;
}

function removeTarget(s: OwState, id: string, events: OwEvent[]) {
  const u = s.units[id];
  if (u) {
    delete s.units[id];
    if (u.demon)
      events.push({ t: 'demonSlain', unitId: u.id, ...(u.demon.lair ? { lair: u.demon.lair } : {}) });
    if (unitDef(u).sovereign && s.status === 'playing') {
      const winner = s.playerOrder.find((p) => p !== u.owner) ?? null;
      s.status = 'ended';
      s.winner = winner;
      if (winner) events.push({ t: 'gameEnded', winner });
    }
    return;
  }
  const b = s.buildings[id];
  if (b) {
    delete s.buildings[id];
    events.push({ t: 'buildingDestroyed', buildingId: id, defId: b.defId, owner: b.owner });
    if (b.span && s.map.bridges?.some((x) => x.id === id)) {
      s.map.bridges = s.map.bridges.filter((x) => x.id !== id);
      // Anyone on the deck who can't swim goes into the river.
      for (const u of Object.values(s.units)) {
        const d = unitDef(u);
        if (d.air || d.domain === 'amphibious' || d.domain === 'naval' || u.embarked) continue;
        if (exactClearance(s.map, u.pos) < 0) {
          events.push({ t: 'drowned', unitId: u.id });
          removeTarget(s, u.id, events);
        }
      }
    }
  }
}

function hurt(s: OwState, id: string, amount: number) {
  const u = s.units[id];
  if (u) u.hp -= amount;
  const b = s.buildings[id];
  if (b) b.hp -= amount;
}

const hpOf = (s: OwState, id: string) => s.units[id]?.hp ?? s.buildings[id]?.hp ?? 0;

/** Is there room for a body of radius r at p (terrain, units, buildings)? */
function siteClear(
  s: OwState,
  p: Vec,
  r: number,
  ignoreBuildingId?: string,
  onWater = false,
  ignoreUnitId?: string,
): boolean {
  if (p.x < r || p.y < r || p.x > s.map.width - r || p.y > s.map.height - r) return false;
  if (exactClearance(s.map, p, onWater ? 'naval' : 'ground') < r) return false;
  if (
    Object.values(s.units).some(
      (u) => u.id !== ignoreUnitId && !unitDef(u).air && dist(u.pos, p) < unitDef(u).radius + r,
    )
  )
    return false;
  return Object.values(s.buildings).every(
    (b) => b.id === ignoreBuildingId || dist(b.pos, p) >= buildingDef(b).radius + r + 4,
  );
}

export type BuildPlan =
  { ok: true; pos: Vec; upgradeId: string | null; span?: { a: Vec; b: Vec } } | { ok: false; error: string };

/** Bridges: longest span, deck half-width, and how far each end reaches onto the bank. */
export const BRIDGE_MAX_SPAN = 320;
export const BRIDGE_HALF_WIDTH = 24;
const BRIDGE_LANDING = 28;
/** Piers (a bridge with no far bank in reach): how far out from the bank they may go. */
export const PIER_MAX = 100;
const PIER_MIN = 30;

/**
 * Where a bridge tapped at `at` would go: the shortest crossing through that point (tried every
 * 10°), from bank to bank, with landings onto solid ground at both ends. With no crossing short
 * enough, a pier from the nearest bank out to the tapped point (30 to 100 out). Null if neither.
 */
export function planBridge(map: OwMap, at: Vec): { a: Vec; b: Vec } | null {
  const ground = (p: Vec) => exactClearance(map, p, 'ground');
  if (ground(at) >= 0) return null; // not on water
  let best: { a: Vec; b: Vec; len: number } | null = null;
  for (let deg = 0; deg < 180; deg += 10) {
    const th = (deg * Math.PI) / 180;
    const dir = { x: Math.cos(th), y: Math.sin(th) };
    const bank = (sign: number): number | null => {
      for (let t = 5; t <= BRIDGE_MAX_SPAN; t += 5) {
        if (ground({ x: at.x + dir.x * sign * t, y: at.y + dir.y * sign * t }) >= 4) return t;
      }
      return null;
    };
    const t1 = bank(1);
    const t2 = bank(-1);
    if (t1 === null || t2 === null || t1 + t2 > BRIDGE_MAX_SPAN) continue;
    const len = t1 + t2;
    if (best && best.len <= len) continue;
    const e1 = t1 + BRIDGE_LANDING;
    const e2 = t2 + BRIDGE_LANDING;
    best = {
      a: roundVec({ x: at.x - dir.x * e2, y: at.y - dir.y * e2 }),
      b: roundVec({ x: at.x + dir.x * e1, y: at.y + dir.y * e1 }),
      len,
    };
  }
  if (best) return { a: best.a, b: best.b };
  // No far bank in reach: a pier out from the near bank to the tapped point (a dock for boats).
  let pier: { a: Vec; len: number } | null = null;
  for (let deg = 0; deg < 360; deg += 10) {
    const th = (deg * Math.PI) / 180;
    const dir = { x: Math.cos(th), y: Math.sin(th) };
    for (let t = 5; t <= PIER_MAX; t += 5) {
      if (ground({ x: at.x + dir.x * t, y: at.y + dir.y * t }) < 4) continue;
      if (!pier || t < pier.len)
        pier = {
          a: roundVec({ x: at.x + dir.x * (t + BRIDGE_LANDING), y: at.y + dir.y * (t + BRIDGE_LANDING) }),
          len: t,
        };
      break;
    }
  }
  return pier && pier.len >= PIER_MIN ? { a: pier.a, b: roundVec(at) } : null;
}

/** Validate a build order and resolve where it lands (rift snapping, in-place upgrades). */
/**
 * Can this builder put up `defId` at `at` now? With `anywhere`, skip the checks that a queued
 * build settles on the way (distance, mana, and having acted this turn).
 */
export function planBuild(
  s: OwState,
  unitId: string,
  defId: string,
  at: Vec,
  opts: { anywhere?: boolean } = {},
): BuildPlan {
  const u = s.units[unitId];
  const d = BUILDING_DEFS[defId];
  if (!d || (d.buildTurns === 0 && d.role !== 'hall')) return { ok: false, error: 'unknown building' };
  if (u && d.faction !== (s.factions?.[u.owner] ?? 'generic'))
    return { ok: false, error: 'not your faction’s building' };
  if (!u || u.owner !== s.activePlayer || s.status !== 'playing')
    return { ok: false, error: 'not your unit' };
  if (d.role === 'hall') {
    if (!unitDef(u).sovereign) return { ok: false, error: 'only your Sovereign can rebuild the Hall' };
    if (Object.values(s.buildings).some((b) => b.owner === u.owner && buildingDef(b).role === 'hall'))
      return { ok: false, error: 'you still have a Hall' };
  } else if (!unitDef(u).builder) return { ok: false, error: 'only builders can build' };
  if (!opts.anywhere && u.hasAttacked) return { ok: false, error: 'this builder already acted this turn' };
  const cost = buildCost(d);
  if (!opts.anywhere && (s.mana[u.owner] ?? 0) < cost) return { ok: false, error: `needs ${cost} mana` };
  const reach = (pos: Vec, r: number) =>
    !!opts.anywhere || dist(u.pos, pos) - unitDef(u).radius - r <= BUILD_REACH;
  if (d.bridge) {
    const span = planBridge(s.map, at);
    if (!span)
      return {
        ok: false,
        error: `bridges go on water, at most ${BRIDGE_MAX_SPAN} across (or ${PIER_MAX} out from a bank)`,
      };
    if (!reach(span.a, 0) && !reach(span.b, 0)) return { ok: false, error: 'too far from the builder' };
    const pos = roundVec({ x: (span.a.x + span.b.x) / 2, y: (span.a.y + span.b.y) / 2 });
    const crowded = Object.values(s.buildings).some(
      (o) => o.span && distToSegment(pos, o.span.a, o.span.b) < BRIDGE_HALF_WIDTH * 3,
    );
    if (crowded) return { ok: false, error: 'too close to another bridge' };
    return { ok: true, pos, upgradeId: null, span };
  }
  if (d.upgradeOf) {
    const base = Object.values(s.buildings).find(
      (b) =>
        b.owner === u.owner &&
        b.defId === d.upgradeOf &&
        b.remaining === 0 &&
        dist(b.pos, at) <= buildingDef(b).radius + 10,
    );
    if (!base)
      return {
        ok: false,
        error: `tap one of your finished ${BUILDING_DEFS[d.upgradeOf]?.name ?? d.upgradeOf}s`,
      };
    if (d.anchor && Object.values(s.buildings).some((b) => b.owner === u.owner && buildingDef(b).anchor)) {
      return { ok: false, error: 'you can only have one Rift Anchor' };
    }
    if (!reach(base.pos, buildingDef(base).radius)) return { ok: false, error: 'too far from the builder' };
    return { ok: true, pos: base.pos, upgradeId: base.id };
  }
  let pos = roundVec(at);
  if (d.onRift) {
    const rift = s.map.rifts.find((r) => dist(r, at) <= RIFT_SNAP);
    if (!rift) return { ok: false, error: 'must be built on a rift site' };
    if (Object.values(s.buildings).some((b) => dist(b.pos, rift) < 1))
      return { ok: false, error: 'that rift is taken' };
    pos = rift;
  }
  if (!reach(pos, d.radius)) return { ok: false, error: 'too far from the builder' };
  if (!siteClear(s, pos, d.radius, undefined, !!d.onWater))
    return { ok: false, error: d.onWater ? 'must be built on open water' : 'no room there' };
  if (d.coastal && !isCoastal(s.map, pos, d.radius))
    return { ok: false, error: 'must be built on the shore' };
  const why = siteNeeds(s.map, d, pos);
  if (why) return { ok: false, error: why };
  return { ok: true, pos, upgradeId: null };
}

/** How far this point is from the nearest terrain of a kind (0 inside it). */
export function distToTerrain(map: OwMap, p: Vec, kind: 'water' | 'forest'): number {
  return Math.max(0, terrainDist(map, p, kind));
}

/** A building that needs water and/or a forest nearby (the Granary): why this site won't do, or null. */
export function siteNeeds(map: OwMap, d: BuildingDef, pos: Vec): string | null {
  const water = d.nearWater !== undefined && distToTerrain(map, pos, 'water') > d.radius + d.nearWater;
  const forest = d.nearForest !== undefined && distToTerrain(map, pos, 'forest') > d.radius + d.nearForest;
  if (water && forest) return 'needs a lake and a forest close by';
  if (water) return 'needs a lake close by';
  if (forest) return 'needs a forest close by';
  return null;
}

/** Where a freshly trained unit appears: the first clear spot on a ring around the building. */
export function trainSpot(s: OwState, b: OwBuilding, defId: string): Vec | null {
  return spotNear(s, b.pos, buildingDef(b).radius, defId);
}

/** Can a new unit of this def stand at `p`: on its terrain, inside the map, clear of bodies? */
export function roomFor(s: OwState, d: UnitDef, p: Vec): boolean {
  const okTerrain = d.air || exactClearance(s.map, p, d.domain ?? 'ground', gaitOf(d)) >= d.radius;
  const inMap =
    p.x > d.radius && p.y > d.radius && p.x < s.map.width - d.radius && p.y < s.map.height - d.radius;
  if (!okTerrain || !inMap) return false;
  const units = Object.values(s.units).every(
    (o) => unitDef(o).air !== d.air || dist(o.pos, p) >= unitDef(o).radius + d.radius,
  );
  return (
    units &&
    (d.air || Object.values(s.buildings).every((o) => dist(o.pos, p) >= buildingDef(o).radius + d.radius))
  );
}

/** How far past the trainer's edge (plus the new unit's radius) you may place a new unit. */
export const PLACE_REACH = 90;

/** Why a new unit can't be placed at `p` beside this trainer, or null. */
export function placeProblem(s: OwState, center: Vec, inner: number, defId: string, p: Vec): string | null {
  const d = UNIT_DEFS[defId];
  if (!d) return 'unknown unit';
  if (dist(center, p) > inner + d.radius + PLACE_REACH) return 'too far from where it is trained';
  if (!roomFor(s, d, roundVec(p))) return 'no room there';
  return null;
}

/** The first clear spot for a new unit on rings around a body of radius `inner` at `center`. */
export function spotNear(s: OwState, center: Vec, inner: number, defId: string): Vec | null {
  const d = UNIT_DEFS[defId];
  if (!d) return null;
  const b = { pos: center };
  const r = inner + d.radius + 6;
  const facing = b.pos.x < s.map.width / 2 ? 0 : Math.PI;
  // Ships look further out, for water deep enough to float in.
  const rings =
    d.domain === 'naval' || d.landSpeed
      ? [0, 1, 2, 3, 4, 5].map((i) => r + i * (d.radius + 8))
      : [r, r + d.radius * 2 + 6];
  for (const ring of rings) {
    for (let i = 0; i < 18; i++) {
      // Alternate either side of "towards the enemy" so new troops step forward first.
      const k = i % 2 === 0 ? i / 2 : -(i + 1) / 2;
      const a = facing + (k * Math.PI) / 9;
      const p = roundVec({ x: b.pos.x + ring * Math.cos(a), y: b.pos.y + ring * Math.sin(a) });
      if (roomFor(s, d, p)) return p;
    }
  }
  return null;
}

/** What one train order costs: units that come in batches (Thralls in pairs) cost that many. */
export const trainPrice = (defId: string): number => {
  const d = UNIT_DEFS[defId];
  return d ? d.cost * (d.batch ?? 1) : Infinity;
};

export function canTrain(s: OwState, buildingId: string, defId: string, pos?: Vec): string | null {
  const b = s.buildings[buildingId];
  if (!b || b.owner !== s.activePlayer || s.status !== 'playing') return 'not your building';
  const bd = buildingDef(b);
  if (b.remaining > 0) return 'still under construction';
  if (!bd.trains.includes(defId)) return `${bd.name} can't train that`;
  if (b.trainedThisTurn) return 'already trained this turn';
  const cost = trainPrice(defId);
  if ((s.mana[b.owner] ?? 0) < cost) return `needs ${cost} mana`;
  if (pos) return placeProblem(s, b.pos, bd.radius, defId, pos);
  if (!trainSpot(s, b, defId)) return 'no room to place the unit';
  return null;
}

/** Totals from a player's finished buildings (and food units), read by the match layer to drive Hell. */
export function economyOf(
  s: OwState,
  player: string,
): { foodBonus: number; foodCap: number; anchor: boolean } {
  let foodBonus = 0;
  let foodCap = 0;
  let anchor = false;
  for (const b of Object.values(s.buildings)) {
    if (b.owner !== player || b.remaining > 0) continue;
    const d = buildingDef(b);
    foodBonus += d.foodBonus;
    foodCap += d.foodCap ?? 0;
    anchor ||= d.anchor;
  }
  // Units that feed Hell while they live (Tidecourt's Fishing Boats).
  for (const u of Object.values(s.units)) {
    if (u.owner !== player) continue;
    const d = unitDef(u);
    foodBonus += d.foodBonus ?? 0;
    foodCap += d.foodCap ?? 0;
  }
  // Thornwild: a Rite stands in for a Rift Anchor.
  anchor ||= (s.rites ?? []).some((r) => r.owner === player);
  return { foodBonus, foodCap, anchor };
}

/**
 * Rift claims (factions with `claimsRifts`, i.e. Thornwild, who can't build Rift Stones): one of
 * your units within this distance of an unbuilt rift site at the start of your turn, with no enemy
 * there, claims it. The claim lasts until an enemy ground unit ends its turn on the site. Claims
 * pay nothing (all mana comes from Hell); the Elder Mother performs the Rite on one.
 */
export const RIFT_HOLD_RADIUS = 60;

/** Rift sites this player has claimed. */
export function heldRifts(s: OwState, player: string): Vec[] {
  return (s.claims ?? []).filter((c) => c.owner === player).map((c) => c.pos);
}

function updateClaims(s: OwState, pid: string, events: OwEvent[]) {
  if (!factionOf(s.factions?.[pid]).claimsRifts) return;
  for (const r of s.map.rifts) {
    if (Object.values(s.buildings).some((b) => dist(b.pos, r) < 1)) continue;
    const near = Object.values(s.units).filter((u) => dist(u.pos, r) <= RIFT_HOLD_RADIUS);
    if (!near.some((u) => u.owner === pid) || near.some((u) => u.owner !== pid)) continue;
    const claims = s.claims ?? [];
    if (claims.some((c) => c.owner === pid && dist(c.pos, r) < 1)) continue;
    s.claims = [...claims.filter((c) => dist(c.pos, r) >= 1), { owner: pid, pos: r }];
    events.push({ t: 'riftClaimed', owner: pid, pos: r });
  }
}

/** The Elder Mother's Rite (a second Gate-Shade) costs this much mana. */
export const RITE_COST = 10;
/** Hell Food an Elder's Forage adds (this turn, up to the cap). */
export const FORAGE_FOOD = 0.5;
/** Enemy ground units ending a turn this close to a Rite break it. */
export const RITE_BREAK_RADIUS = 50;

/** What a mobile trainer (an Elder, a Coral-shaper) pays to call up a unit: its plain cost. */
export const calledCost = (defId: string): number => UNIT_DEFS[defId]?.cost ?? 0;

/** Why a mobile trainer can't call up this unit now, or null if it can. */
export function canTrainFrom(s: OwState, unitId: string, defId: string, pos?: Vec): string | null {
  const u = s.units[unitId];
  if (!u || !canActOw(s, u)) return 'not your unit';
  const d = unitDef(u);
  if (!(d.trains ?? []).includes(defId)) return `${d.name} can't train that`;
  if (u.hasAttacked) return 'already acted this turn';
  if ((s.mana[u.owner] ?? 0) < calledCost(defId)) return `needs ${calledCost(defId)} mana`;
  if (pos) return placeProblem(s, u.pos, d.radius, defId, pos);
  if (!spotNear(s, u.pos, d.radius, defId)) return 'no room nearby';
  return null;
}

export function canForage(s: OwState, u: OwUnit): boolean {
  return canActOw(s, u) && !u.hasAttacked && unitDef(u).keywords.includes('forage') && inForest(s.map, u.pos);
}

/** Why this unit can't perform the Rite here, or null. Returns the rift site it would use. */
export function planRite(s: OwState, u: OwUnit): { ok: true; pos: Vec } | { ok: false; error: string } {
  if (!canActOw(s, u) || u.hasAttacked) return { ok: false, error: 'cannot act now' };
  if (!unitDef(u).keywords.includes('rite')) return { ok: false, error: 'only the Elder Mother can' };
  if ((s.rites ?? []).some((r) => r.owner === u.owner))
    return { ok: false, error: 'you already hold a Rite' };
  const rift = heldRifts(s, u.owner).find((r) => dist(r, u.pos) <= RIFT_SNAP);
  if (!rift) return { ok: false, error: 'stand on a rift site you hold' };
  if ((s.mana[u.owner] ?? 0) < RITE_COST) return { ok: false, error: `needs ${RITE_COST} mana` };
  return { ok: true, pos: rift };
}

/** The whole route for a standing order, ignoring this turn's movement budget (null if none). */
export function orderRoute(s: OwState, u: OwUnit, to: Vec): PathResult | null {
  if (u.owner !== s.activePlayer) return null;
  // Friends are walked through: only where it stops each turn has to be clear of them.
  return findPath(s.map, { ...moveQuery(s, u, 1e9), occupants: [] }, roundVec(to));
}

/**
 * How far toward `to` (its order, by default) `u` gets this turn: the furthest legal stop on the
 * route, or null. `budget` caps the movement used (a group keeps to its slowest member's pace).
 */
export function orderStep(
  s: OwState,
  u: OwUnit,
  to: Vec | undefined = u.order,
  budget = u.movesLeft,
): Vec | null {
  if (!to || u.movesLeft <= 0 || budget <= 0) return null;
  const route = orderRoute(s, u, to);
  if (!route) return null;
  const moves = Math.min(u.movesLeft, budget);
  const paced = moves < u.movesLeft ? { ...u, movesLeft: moves } : u;
  const field = unitCostField(s, paced);
  if (planMove(s, paced, to, field)) return roundVec(to);
  // Walk the route up to the budget, then back off until the stop is legal (not on a friend).
  const ud = unitDef(u);
  const air = ud.air;
  const pts = route.path;
  let spent = 0;
  let stop: Vec = u.pos;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = pathCost(s.map, [a, b], air, gaitOf(ud), ud.domain ?? 'ground');
    if (spent + seg <= moves - 1) {
      spent += seg;
      stop = b;
      continue;
    }
    const t = Math.max(0, (moves - 1 - spent) / seg);
    stop = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    break;
  }
  // Back off toward the unit in small steps until the stop is legal: at each, a free spot beside
  // the route will do too (a column on one path would otherwise stop on each other's heels).
  const r = ud.radius;
  for (let k = 0; k < 40; k++) {
    const p = roundVec(stop);
    if (dist(p, u.pos) < 1) return null;
    if (planMove(s, paced, p, field)) return p;
    if (k % 3 === 0)
      for (const ring of [2 * r + 2, 3 * r + 4])
        for (let j = 0; j < 8; j++) {
          const a = (j * Math.PI) / 4;
          const q = roundVec({ x: p.x + ring * Math.cos(a), y: p.y + ring * Math.sin(a) });
          if (dist(q, to) < dist(p, to) + ring * 0.5 && planMove(s, paced, q, field)) return q;
        }
    const d = dist(stop, u.pos);
    stop = { x: stop.x + ((u.pos.x - stop.x) * 10) / d, y: stop.y + ((u.pos.y - stop.y) * 10) / d };
  }
  return null;
}

/** Drop a unit's standing order, with the group it walked in and any voyage it was on. */
export function clearOrder(u: OwUnit): void {
  delete u.order;
  delete u.group;
  delete u.voyage;
}

/** Movement cost over the map's terrain alone (no units) from `from`, for a unit of this def. */
function terrainField(map: OwMap, d: UnitDef, from: Vec): CostField {
  return costField(map, {
    from,
    radius: d.radius,
    air: d.air,
    domain: d.domain ?? 'ground',
    gait: gaitOf(d),
    budget: 1e9,
    blockers: [],
    occupants: [],
  });
}
const fieldAt = (map: OwMap, f: CostField, p: Vec): number =>
  f.cost[cellIndex(map, p, f.cols, f.rows)] ?? Infinity;
const cellCentre = (f: CostField, i: number): Vec => ({
  x: ((i % f.cols) + 0.5) * CELL,
  y: (Math.floor(i / f.cols) + 0.5) * CELL,
});

/**
 * How a land unit gets to `to` by water when it can't walk there: where to stand, where to take
 * to the water (from one of its bridges, or any shore for some factions), and where to sail to
 * come ashore within walking distance of `to`. Null if it can't (or needn't: it can fly, swim or
 * sail already). An embarked unit plans just the sailing.
 */
export function voyageFor(s: OwState, u: OwUnit, to: Vec): NonNullable<OwUnit['voyage']> | null {
  const land = UNIT_DEFS[u.defId];
  if (!land || land.air || (land.domain ?? 'ground') !== 'ground' || u.demon) return null;
  const boat = afloatDef(land);
  const reach = 2 * land.radius + EMBARK_REACH - 4;
  const ashore = terrainField(s.map, land, to);
  // Where it could set out from, and roughly how many turns getting there and across would take.
  const starts: { stand: Vec; launch: Vec; turns: number }[] = [];
  if (u.embarked) starts.push({ stand: u.pos, launch: u.pos, turns: 0 });
  else {
    const walk = costField(s.map, moveQuery(s, u, 1e9));
    const score = (stand: Vec, launch: Vec) =>
      fieldAt(s.map, walk, stand) / land.move + dist(launch, to) / boat.move;
    if (factionOf(s.factions?.[u.owner]).embark === 'anywhere') {
      for (let i = 0; i < walk.cost.length; i++) {
        if (!Number.isFinite(walk.cost[i]!)) continue;
        const c = cellCentre(walk, i);
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          const w = roundVec({
            x: c.x + (2 * land.radius + 6) * Math.cos(a),
            y: c.y + (2 * land.radius + 6) * Math.sin(a),
          });
          if (exactClearance(s.map, w, 'naval') >= land.radius)
            starts.push({ stand: c, launch: w, turns: score(c, w) });
        }
      }
    } else {
      for (const b of Object.values(s.buildings)) {
        if (b.owner !== u.owner || b.remaining > 0 || !b.span) continue;
        const { a, b: e } = b.span;
        const len = Math.max(1, dist(a, e));
        const n = { x: -(e.y - a.y) / len, y: (e.x - a.x) / len };
        const mid = roundVec({ x: (a.x + e.x) / 2, y: (a.y + e.y) / 2 });
        if (!Number.isFinite(fieldAt(s.map, walk, mid))) continue;
        const off = BRIDGE_HALF_WIDTH + land.radius + 6;
        for (const k of [1, -1]) {
          const w = roundVec({ x: mid.x + n.x * off * k, y: mid.y + n.y * off * k });
          if (exactClearance(s.map, w, 'naval') >= land.radius)
            starts.push({ stand: mid, launch: w, turns: score(mid, w) });
        }
      }
    }
  }
  starts.sort((a, b) => a.turns - b.turns || a.launch.x - b.launch.x || a.launch.y - b.launch.y);
  let best: { v: NonNullable<OwUnit['voyage']>; turns: number } | null = null;
  const tried: Vec[] = [];
  for (const st of starts) {
    if (tried.length >= 3) break;
    if (tried.some((p) => dist(p, st.launch) < 60)) continue;
    tried.push(st.launch);
    const sea = terrainField(s.map, boat, st.launch);
    // Come ashore where the water is nearest (in turns) a spot it can walk to the goal from.
    for (let i = 0; i < ashore.cost.length; i++) {
      const walkOn = ashore.cost[i]!;
      if (!Number.isFinite(walkOn)) continue;
      const p = cellCentre(ashore, i);
      const c0 = i % ashore.cols;
      const r0 = Math.floor(i / ashore.cols);
      for (let dr = -2; dr <= 2; dr++)
        for (let dc = -2; dc <= 2; dc++) {
          const c = c0 + dc;
          const r = r0 + dr;
          if (c < 0 || r < 0 || c >= sea.cols || r >= sea.rows) continue;
          const sail = sea.cost[r * sea.cols + c]!;
          if (!Number.isFinite(sail)) continue;
          const w = cellCentre(sea, r * sea.cols + c);
          if (dist(w, p) > reach) continue;
          const turns = st.turns + sail / boat.move + walkOn / land.move;
          if (!best || turns < best.turns)
            best = { v: { stand: st.stand, launch: st.launch, landAt: w }, turns };
        }
    }
  }
  return best?.v ?? null;
}

/** Can `u` get to `to` at all: on foot (or wing, or keel), or by taking to the water? */
export const canGetTo = (s: OwState, u: OwUnit, to: Vec): boolean =>
  (!u.embarked && !!orderRoute(s, u, to)) || !!voyageFor(s, u, to);

/**
 * Spots for a group sent to `to`: the group's shape, closed up, with the front rank on `to`
 * facing the way it's going. Each spot is moved to the nearest clear ground (or water) its unit
 * can stand on, apart from the others' spots and from anyone not in the group.
 */
export function formationSpots(s: OwState, units: OwUnit[], to: Vec): Map<string, Vec> {
  const out = new Map<string, Vec>();
  if (!units.length) return out;
  const mid = {
    x: units.reduce((t, u) => t + u.pos.x, 0) / units.length,
    y: units.reduce((t, u) => t + u.pos.y, 0) / units.length,
  };
  const len = dist(mid, to);
  const dir = len > 1 ? { x: (to.x - mid.x) / len, y: (to.y - mid.y) / len } : { x: 1, y: 0 };
  const side = { x: -dir.y, y: dir.x };
  const gap = 2 * Math.max(...units.map((u) => unitDef(u).radius)) + 10;
  const cols = Math.ceil(Math.sqrt(units.length));
  const depth = (u: OwUnit) => (u.pos.x - mid.x) * dir.x + (u.pos.y - mid.y) * dir.y;
  const lateral = (u: OwUnit) => (u.pos.x - mid.x) * side.x + (u.pos.y - mid.y) * side.y;
  // Front to back, then left to right: whoever leads now leads at the end.
  const ranked = [...units].sort((a, b) => depth(b) - depth(a) || a.id.localeCompare(b.id));
  const ids = new Set(units.map((u) => u.id));
  const taken: { pos: Vec; r: number }[] = [];
  for (let row = 0; row * cols < ranked.length; row++) {
    const rank = ranked
      .slice(row * cols, row * cols + cols)
      .sort((a, b) => lateral(a) - lateral(b) || a.id.localeCompare(b.id));
    rank.forEach((u, j) => {
      const off = (j - (rank.length - 1) / 2) * gap;
      const want = { x: to.x + side.x * off - dir.x * row * gap, y: to.y + side.y * off - dir.y * row * gap };
      const q = moveQuery(s, u, 0);
      // Group-mates are moving away; the spots already handed out are what's taken.
      q.occupants = [
        ...q.occupants.filter((o) => !units.some((m) => ids.has(m.id) && m.pos === o.pos)),
        ...taken,
      ];
      const r = unitDef(u).radius;
      let spot: Vec | null = null;
      for (let ring = 0; ring <= 200 && !spot; ring += 10) {
        const n = ring === 0 ? 1 : Math.max(6, Math.round((2 * Math.PI * ring) / 12));
        for (let k = 0; k < n && !spot; k++) {
          const a = (k / n) * Math.PI * 2;
          const p = roundVec({ x: want.x + ring * Math.cos(a), y: want.y + ring * Math.sin(a) });
          if (canStand(s.map, q, p)) spot = p;
        }
      }
      const at = spot ?? roundVec(want);
      out.set(u.id, at);
      taken.push({ pos: at, r });
    });
  }
  return out;
}

/**
 * A free spot near `p` where `u` can stand and that it can get to, for an order whose own spot a
 * friend has settled on (or null).
 */
function freeSpotNear(s: OwState, u: OwUnit, p: Vec): Vec | null {
  const q = moveQuery(s, u, 0);
  const r = unitDef(u).radius;
  for (let ring = r; ring <= 8 * r + 80; ring += Math.max(8, r)) {
    const n = Math.max(8, Math.round((2 * Math.PI * ring) / 14));
    const ring0 = Array.from({ length: n }, (_, k) =>
      roundVec({
        x: p.x + ring * Math.cos((k / n) * Math.PI * 2),
        y: p.y + ring * Math.sin((k / n) * Math.PI * 2),
      }),
    ).sort((a, b) => dist(a, u.pos) - dist(b, u.pos));
    for (const c of ring0) if (canStand(s.map, q, c) && canGetTo(s, u, c)) return c;
  }
  return null;
}

/** Carry out the active player's standing orders (end of their Overworld phase). Mutates `s`. */
/** The owner of loose Overworld demons: hostile to everyone. */
export const DEMON = 'demon';
/** How far a loose demon notices things to smash. */
export const DEMON_SENSE = 450;

/**
 * Raise a demon in the Overworld near `near`. Loose by default (owner DEMON, acting after
 * `releasedBy`'s turns); with `owner`, it's that player's to command until turn `until`.
 */
export function summonDemon(
  s: OwState,
  near: Vec,
  releasedBy: string,
  events: OwEvent[],
  opts: { owner?: string; until?: number; lair?: { q: number; r: number } } = {},
): OwUnit | null {
  const spot = spotNear(s, near, 0, DEMON_UNIT_ID);
  if (!spot) return null;
  const u = addUnit(s, opts.owner ?? DEMON, DEMON_UNIT_ID, spot);
  u.demon = { releasedBy, ...(opts.lair ? { lair: opts.lair } : {}) };
  if (opts.owner && opts.until !== undefined) u.pact = { until: opts.until };
  events.push({ t: 'demonRisen', unitId: u.id, pos: u.pos, releasedBy, pact: !!opts.owner });
  return u;
}

/**
 * Loose demons released by `pid` take a turn: smash the nearest unit or building they sense
 * (moving in if needed), or else lumber toward the biggest army around.
 */
export function demonsAct(s: OwState, pid: string, events: OwEvent[]): void {
  const version = s.version;
  const active = s.activePlayer;
  try {
    s.activePlayer = DEMON;
    const loose = Object.values(s.units).filter((u) => u.owner === DEMON && u.demon?.releasedBy === pid);
    for (const d of loose) {
      if (!s.units[d.id] || s.status !== 'playing') continue;
      d.movesLeft = unitDef(d).move;
      d.hasAttacked = false;
      d.movedThisTurn = false;
      const near = [...Object.values(s.units).filter((u) => u.owner !== DEMON), ...Object.values(s.buildings)]
        .map((t) => ({ id: t.id, d: dist(t.pos, d.pos) }))
        .filter((t) => t.d <= DEMON_SENSE)
        .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
      let struck = false;
      for (const t of near.slice(0, 6)) {
        const r = applyOwCommand(s, { type: 'moveAttack', unitId: d.id, targetId: t.id }, { inPlace: true });
        if (r.ok) {
          events.push(...r.events);
          struck = true;
          break;
        }
      }
      if (struck || !s.units[d.id]) continue;
      const heart = biggestArmy(s, d.pos);
      if (!heart) continue;
      // The heart of a packed army is occupied: aim for the nearest open ground around it.
      const rings = [0, 40, 80, 120, 160].flatMap((r) =>
        r === 0
          ? [heart]
          : Array.from({ length: 12 }, (_, k) =>
              roundVec({
                x: heart.x + r * Math.cos((k * Math.PI) / 6),
                y: heart.y + r * Math.sin((k * Math.PI) / 6),
              }),
            ),
      );
      const goal = rings.find((p) => orderRoute(s, d, p));
      if (!goal) continue;
      d.order = goal;
      const walked: OwEvent[] = [];
      walkOrder(s, d, walked);
      clearOrder(d);
      events.push(...walked.filter((e) => e.t === 'moved'));
    }
  } finally {
    s.activePlayer = active;
    s.version = version;
  }
}

/** The heart of the largest player army within reach of a demon (or null if nobody's near). */
function biggestArmy(s: OwState, from: Vec): Vec | null {
  let best: OwUnit[] = [];
  for (const pid of s.playerOrder) {
    const army = Object.values(s.units).filter((u) => u.owner === pid && dist(u.pos, from) <= 1600);
    if (army.length > best.length) best = army;
  }
  if (best.length === 0) return null;
  const mid = {
    x: best.reduce((t, u) => t + u.pos.x, 0) / best.length,
    y: best.reduce((t, u) => t + u.pos.y, 0) / best.length,
  };
  // Head for the unit nearest the army's middle: the middle itself may be water or a cliff.
  const heart = [...best].sort((a, b) => dist(a.pos, mid) - dist(b.pos, mid) || a.id.localeCompare(b.id))[0]!;
  return roundVec(heart.pos);
}

/** How far ahead of its slowest member (by the way left to go) a group lets the others get. */
const GROUP_SLACK = 100;
/** Movement a unit needs left to try its order again in the same turn, after stopping short. */
const RETRY_MOVES = 30;

export function runOrders(s: OwState, events: OwEvent[], only?: ReadonlySet<string>): void {
  // Whoever is nearest its goal walks first, so a column doesn't jam itself; then everyone still
  // short of it (boxed in by a friend who hadn't moved yet) tries again, until nobody gets further.
  const mine = Object.values(s.units).filter(
    (u) => u.owner === s.activePlayer && (u.order || u.queued) && (!only || only.has(u.id)),
  );
  const last = Number.MAX_SAFE_INTEGER;
  const units = mine.sort(
    (a, b) =>
      (a.order ? dist(a.pos, a.order) : 0) - (b.order ? dist(b.pos, b.order) : 0) ||
      (a.orderedAt ?? last) - (b.orderedAt ?? last) ||
      a.id.localeCompare(b.id),
  );
  // A group keeps together: this turn each member walks only as far as keeps it level with the
  // one furthest behind (by the way left to go), so they close on their spots side by side and
  // arrive together. (Members crossing water go at their own pace.)
  const left = new Map<string, number>();
  const behind = new Map<number, number>();
  for (const u of units) {
    if (u.group === undefined || !u.order || u.embarked) continue;
    const route = orderRoute(s, u, u.order);
    if (!route) continue;
    left.set(u.id, route.cost);
    behind.set(u.group, Math.max(behind.get(u.group) ?? 0, route.cost - u.movesLeft));
  }
  const pace = (u: OwUnit) => {
    const l = left.get(u.id);
    return l === undefined || u.group === undefined
      ? Infinity
      : l - Math.max(0, (behind.get(u.group) ?? 0) - GROUP_SLACK);
  };
  // In a group, whoever is furthest behind goes first: it walks through the others (friends don't
  // block) and stops beyond them, rather than being boxed in by the ones waiting for it.
  units.sort((a, b) =>
    a.group !== undefined && a.group === b.group ? (left.get(b.id) ?? 0) - (left.get(a.id) ?? 0) : 0,
  );
  const spent = new Map<string, number>();
  const walked = new Set<string>();
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const u of units) {
      if (!s.units[u.id]) continue;
      // (Under 2 movement left there's nowhere to go: e.g. orders already ran on entering Hell.)
      // Later passes: whoever hasn't got going yet, or was stopped well short by a friend who has
      // since moved on (no second steps of a point or two).
      if (u.order && u.movesLeft >= (walked.has(u.id) ? RETRY_MOVES : 2)) {
        const cap = pace(u) - (spent.get(u.id) ?? 0);
        // Waiting for the rest of its group isn't being blocked.
        if (cap < 2) {
          walked.add(u.id);
          continue;
        }
        const before = u.movesLeft;
        if (walkOrder(s, u, events, cap)) {
          moved = true;
          walked.add(u.id);
          spent.set(u.id, (spent.get(u.id) ?? 0) + before - u.movesLeft);
        }
      }
      if (pass === 0 && u.queued && s.units[u.id]) runQueued(s, u, events);
    }
    if (!moved) break;
  }
  for (const u of units)
    if (s.units[u.id] && u.order && !walked.has(u.id) && u.movesLeft >= 2)
      events.push({ t: 'orderBlocked', unitId: u.id });
}

/** Fire damage for a ground unit, at most once a turn: walking through a fire, or ending the turn in one. */
function burnUnit(s: OwState, u: OwUnit, fire: { damage: number }[], events: OwEvent[]): void {
  if (fire.length === 0 || u.burned || unitDef(u).air) return;
  const dmg =
    Math.max(...fire.map((f) => f.damage)) * (unitDef(u).keywords.includes('flammable') ? FIRE_MULT : 1);
  u.hp -= dmg;
  u.burned = true;
  events.push({ t: 'burned', unitId: u.id, damage: dmg, killed: u.hp <= 0 });
  if (u.hp <= 0) removeTarget(s, u.id, events);
}

/**
 * The fires burning a unit of radius `r` standing at `p`. Fire only takes on dry land: not on
 * water, the sand along a shore or bridge decks (a Pyromancer's strike still hurts there; the
 * ground just won't catch). Bridges don't burn: a strike destroys one anyway.
 */
export function firesAt(s: Pick<OwState, 'burns' | 'map'>, p: Vec, r = 0): NonNullable<OwState['burns']> {
  const near = (s.burns ?? []).filter((f) => dist(f.pos, p) <= f.r + r);
  return near.length && burnable(s.map, p) ? near : [];
}

/** A lava crust's half width: a little narrower than a built bridge. */
export const CRUST_HALF_WIDTH = 20;
/** The longest single piece of crust (a long swim leaves a chain of them). */
const CRUST_PIECE = 40;

/**
 * A Salamander's wake: the open water along its path hardens into lava crust, pieces of deck
 * anyone can walk (ships can't pass) that sink after a few of its owner's turns or when broken.
 * Only on water: on land (or a deck already there) it leaves nothing.
 */
function crustAlong(s: OwState, u: OwUnit, path: Vec[], events: OwEvent[]): void {
  const d = unitDef(u);
  if (!d.crust) return;
  const def = Object.values(BUILDING_DEFS).find((b) => b.faction === d.faction && b.role === 'crust');
  if (!def) return;
  const pts = path.length ? path : [u.pos];
  const steps: Vec[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const n = Math.max(1, Math.ceil(dist(a, b) / 8));
    for (let k = 1; k <= n; k++)
      steps.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  // Runs of open water along the path, each cut into pieces of at most CRUST_PIECE.
  const lay = (a: Vec, b: Vec) => {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const c = addBuilding(s, u.owner, def.id, mid, 0);
    c.span = { a: roundVec(a), b: roundVec(b) };
    c.expires = d.crust ?? 3;
    s.map.bridges = [
      ...(s.map.bridges ?? []),
      { id: c.id, a: c.span.a, b: c.span.b, halfWidth: CRUST_HALF_WIDTH },
    ];
    events.push({ t: 'buildingFinished', buildingId: c.id, defId: def.id, owner: u.owner });
  };
  // A deck only bears weight between its ends, so a run reaches a little onto the dry ground at
  // each end, as a bridge does from bank to bank.
  const past = (a: Vec, b: Vec, by: number): Vec => {
    const l = dist(a, b) || 1;
    return { x: b.x + ((b.x - a.x) / l) * by, y: b.y + ((b.y - a.y) / l) * by };
  };
  const ONTO_LAND = 14;
  let from: Vec | null = null;
  let last: Vec | null = null;
  // Open water as it was before this walk (a piece just laid mustn't split the run).
  const wets = steps.map((p) => inWater(s.map, p));
  for (const [i, p] of steps.entries()) {
    const wet = wets[i]!;
    if (wet && !from) from = last ? past(p, last, ONTO_LAND) : p;
    if (wet && from && dist(from, p) >= CRUST_PIECE) {
      lay(from, p);
      from = p;
    }
    if (!wet && from && last) {
      lay(from, past(last, p, ONTO_LAND));
      from = null;
    }
    last = p;
  }
  if (from && last) lay(from, dist(from, last) < 1 ? { x: last.x + 1, y: last.y } : last);
}

/** Walking through fire burns too (friend's or foe's): any burning ground the path crosses. */
function burnAlong(s: OwState, u: OwUnit, path: Vec[], events: OwEvent[]): void {
  const r = unitDef(u).radius;
  const pts = path.length ? path : [u.pos];
  // Check the path every few units, so a walk that only clips a fire's dry edge still burns.
  const steps: Vec[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const n = Math.max(1, Math.ceil(dist(a, b) / 8));
    for (let k = 1; k <= n; k++)
      steps.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  const fire = new Set(steps.flatMap((p) => firesAt(s, p, r)));
  burnUnit(s, u, [...fire], events);
}

/**
 * One turn's walk along a standing order, or its next stage across water (walk to the launch,
 * take to the water, sail, come ashore); false if there was nothing to do. `cap`: the most
 * movement to use (a group's pace).
 */
function walkOrder(s: OwState, u: OwUnit, events: OwEvent[], cap = Infinity): boolean {
  const order = u.order!;
  // Its spot taken by a friend who has settled there (no order of its own): the nearest free one.
  const r = unitDef(u).radius;
  const squatter = Object.values(s.units).find(
    (o) =>
      o.id !== u.id &&
      o.owner === u.owner &&
      !o.order &&
      unitDef(o).air === unitDef(u).air &&
      dist(o.pos, order) < unitDef(o).radius + r,
  );
  if (squatter) {
    const free = freeSpotNear(s, u, order);
    if (!free) return false;
    u.order = free;
  }
  if (!u.embarked && orderRoute(s, u, u.order!)) {
    delete u.voyage;
    return stepTo(s, u, u.order!, events, cap);
  }
  // Across the water.
  const v = u.voyage ?? voyageFor(s, u, u.order!);
  if (!v) return false;
  u.voyage = v;
  const reach = 2 * r + EMBARK_REACH;
  if (u.embarked) {
    const there = dist(u.pos, v.landAt) <= CELL * 1.5;
    const sailed = there ? false : stepTo(s, u, v.landAt, events, cap);
    if (sailed && dist(u.pos, v.landAt) > CELL * 1.5) return true;
    // At the landing (or as near as the boat gets): ashore where the walk on is shortest.
    const on = terrainField(s.map, UNIT_DEFS[u.defId]!, u.order!);
    const spot = landSpots(s, u.id)
      .map((p) => ({ p, c: fieldAt(s.map, on, p) }))
      .filter((x) => Number.isFinite(x.c))
      .sort((a, b) => a.c - b.c || a.p.x - b.p.x || a.p.y - b.p.y)[0];
    if (!spot) return sailed;
    comeAshore(s, u, spot.p, events);
    delete u.voyage;
    return true;
  }
  // On foot: at the launch, take to the water; otherwise walk there first.
  const launch = embarkSpots(s, u.id)
    .filter((p) => dist(p, v.launch) <= reach)
    .sort((a, b) => dist(a, v.launch) - dist(b, v.launch) || a.x - b.x || a.y - b.y)[0];
  if (launch && dist(u.pos, v.stand) <= reach + CELL) {
    takeToWater(s, u, launch, events);
    return true;
  }
  if (dist(u.pos, v.stand) < 1) return false; // there, but no room on the water (or no mana)
  return stepTo(s, u, v.stand, events, cap);
}

/** Walk (or sail) as far toward `to` as this turn allows; false if there was no step to take. */
function stepTo(s: OwState, u: OwUnit, to: Vec, events: OwEvent[], cap = Infinity): boolean {
  const step = orderStep(s, u, to, cap);
  if (!step) return false;
  const plan = planMove(s, u, step)!;
  const order = u.order!;
  u.pos = step;
  delete u.revealed;
  u.movesLeft = Math.max(0, Math.round((u.movesLeft - plan.cost) * 100) / 100);
  u.movedThisTurn = true;
  u.fortified = false;
  events.push({ t: 'moved', unitId: u.id, path: plan.path.map(roundVec), cost: plan.cost });
  crustAlong(s, u, plan.path, events);
  burnAlong(s, u, plan.path, events);
  if (!s.units[u.id]) return true;
  if (dist(step, order) < 1) {
    clearOrder(u);
    events.push({ t: 'orderDone', unitId: u.id });
  }
  return true;
}

/** A land unit takes to the water at `to`, paying for it; it keeps any order (and its voyage). */
function takeToWater(s: OwState, u: OwUnit, to: Vec, events: OwEvent[]): void {
  const price = embarkCostOf(unitDef(u));
  s.mana[u.owner] = Math.round(((s.mana[u.owner] ?? 0) - price) * 100) / 100;
  // Taking to the water takes the rest of its move (it can still strike from the boat).
  delete u.revealed;
  u.embarked = true;
  u.pos = to;
  u.movesLeft = 0;
  u.movedThisTurn = true;
  u.fortified = false;
  events.push({ t: 'embarked', unitId: u.id, pos: to, cost: price });
}

/** An embarked unit comes ashore at `to`; landing takes the rest of its move. */
function comeAshore(s: OwState, u: OwUnit, to: Vec, events: OwEvent[]): void {
  delete u.embarked;
  u.pos = to;
  u.movesLeft = 0;
  u.movedThisTurn = true;
  u.fortified = false;
  events.push({ t: 'landed', unitId: u.id, pos: to });
}

/** Put up a building (the build command, or a queued build arriving). */
/** What a building costs to build (a Hall is only ever rebuilt, by the Sovereign). */
export const buildCost = (d: { role: string; cost: number }): number =>
  d.role === 'hall' ? HALL_REBUILD.cost : d.cost;
const buildTime = (d: { role: string; buildTurns: number }): number =>
  d.role === 'hall' ? HALL_REBUILD.turns : d.buildTurns;

/** The buildings this unit can put up now: a Builder's list, or a Sovereign's lost Hall. */
export function buildableBy(s: OwState, u: OwUnit): BuildingDef[] {
  const ud = unitDef(u);
  const faction = s.factions?.[u.owner] ?? 'generic';
  const mine = Object.values(BUILDING_DEFS).filter((d) => d.faction === faction);
  if (ud.builder) return mine.filter((d) => d.buildTurns > 0 && d.role !== 'hall');
  if (
    ud.sovereign &&
    !Object.values(s.buildings).some((b) => b.owner === u.owner && buildingDef(b).role === 'hall')
  )
    return mine.filter((d) => d.role === 'hall');
  return [];
}

function startBuild(
  s: OwState,
  u: OwUnit,
  defId: string,
  plan: Extract<BuildPlan, { ok: true }>,
  events: OwEvent[],
) {
  const d = BUILDING_DEFS[defId]!;
  const cost = buildCost(d);
  s.mana[u.owner] = (s.mana[u.owner] ?? 0) - cost;
  let b: OwBuilding;
  if (plan.upgradeId) {
    b = s.buildings[plan.upgradeId]!;
    b.defId = d.id;
    b.remaining = d.buildTurns;
    b.hp = Math.min(d.hp, b.hp + (d.hp - buildingDef({ defId: d.upgradeOf ?? d.id }).hp));
  } else {
    b = addBuilding(s, u.owner, d.id, plan.pos, buildTime(d));
    if (plan.span) b.span = plan.span;
  }
  u.hasAttacked = true;
  u.movesLeft = 0;
  events.push({ t: 'buildStarted', buildingId: b.id, defId: d.id, owner: u.owner, cost });
}

/** A mobile trainer (Elder) calls up a unit beside itself. */
function callUp(s: OwState, trainer: OwUnit, defId: string, events: OwEvent[], pos?: Vec) {
  const cost = calledCost(defId);
  const spot = pos ? roundVec(pos) : spotNear(s, trainer.pos, unitDef(trainer).radius, defId)!;
  s.mana[trainer.owner] = (s.mana[trainer.owner] ?? 0) - cost;
  trainer.hasAttacked = true;
  const nu = addUnit(s, trainer.owner, defId, spot, true);
  events.push({ t: 'called', unitId: nu.id, defId, trainerId: trainer.id, cost });
}

/**
 * Can this unit queue `defId` at `at`? If so, where the job is (a building snaps to its rift or
 * bridge line) and the point it walks to; otherwise why not.
 */
export function canQueue(
  s: OwState,
  u: OwUnit,
  defId: string,
  at: Vec,
): { pos: Vec; approach: Vec } | string {
  const ud = unitDef(u);
  const bd = BUILDING_DEFS[defId];
  if (bd && (ud.builder || (ud.sovereign && bd.role === 'hall'))) {
    const plan = planBuild(s, u.id, defId, at, { anywhere: true });
    if (!plan.ok) return plan.error;
    // Walk to just short of the site, on the near side.
    let approach: Vec;
    if (plan.span) {
      const { a, b } = plan.span;
      approach = dist(a, u.pos) <= dist(b, u.pos) ? a : b;
    } else {
      const r = plan.upgradeId ? buildingDef(s.buildings[plan.upgradeId]!).radius : bd.radius;
      const gap = r + ud.radius + BUILD_REACH / 2;
      const dd = dist(plan.pos, u.pos);
      approach =
        dd <= gap
          ? u.pos
          : roundVec({
              x: plan.pos.x + ((u.pos.x - plan.pos.x) / dd) * gap,
              y: plan.pos.y + ((u.pos.y - plan.pos.y) / dd) * gap,
            });
    }
    if (dist(approach, u.pos) >= 1 && !orderRoute(s, u, approach)) return 'no way to get there';
    return { pos: plan.pos, approach };
  }
  if (UNIT_DEFS[defId] && (ud.trains ?? []).includes(defId)) {
    const to = roundVec(at);
    if (dist(to, u.pos) >= 1 && !orderRoute(s, u, to)) return 'no way to get there';
    return { pos: to, approach: to };
  }
  return `${ud.name} can't make that`;
}

/**
 * A queued job, checked whenever the unit's orders run (and when it's queued): start it once
 * the unit is close enough and the mana is there, wait if only the mana is short, and give it up
 * if the site has become impossible (someone built there, the rift was taken…).
 */
function runQueued(s: OwState, u: OwUnit, events: OwEvent[]) {
  const q = u.queued!;
  const drop = (reason: string) => {
    delete u.queued;
    clearOrder(u);
    events.push({ t: 'queueDropped', unitId: u.id, defId: q.defId, reason });
  };
  if (BUILDING_DEFS[q.defId]) {
    const plan = planBuild(s, u.id, q.defId, q.pos);
    if (plan.ok) {
      delete u.queued;
      clearOrder(u);
      startBuild(s, u, q.defId, plan, events);
      return;
    }
    const loose = planBuild(s, u.id, q.defId, q.pos, { anywhere: true });
    if (!loose.ok) drop(loose.error);
    else if (!u.order && plan.error === 'too far from the builder') {
      // Arrived but still out of reach (pushed aside on the way): walk the rest.
      const again = canQueue(s, u, q.defId, q.pos);
      if (typeof again === 'string') drop(again);
      else if (dist(again.approach, u.pos) < 1) drop('can’t get close enough');
      else u.order = again.approach;
    }
    return;
  }
  if (u.order) return; // an Elder calls up only once it's there
  const why = canTrainFrom(s, u.id, q.defId);
  if (!why) {
    delete u.queued;
    callUp(s, u, q.defId, events);
  } else if (!u.hasAttacked && (s.mana[u.owner] ?? 0) >= calledCost(q.defId)) {
    // Not short of mana, and not just busy this turn: it can't be done here.
    drop(why);
  }
}

/** The finished bridges of this unit's owner that it stands on (it embarks from the deck). */
function launchBridges(s: OwState, u: OwUnit): { a: Vec; b: Vec }[] {
  return Object.values(s.buildings)
    .filter((b) => b.owner === u.owner && b.remaining === 0 && !!b.span)
    .map((b) => b.span!)
    .filter((sp) => distToSegment(u.pos, sp.a, sp.b) <= BRIDGE_HALF_WIDTH);
}

/**
 * Why this unit can't embark (take to the water at `to`) now, or null if it can. Any land unit
 * can, for EMBARK_COST mana (or its own `embarkCost`): standing on one of its own bridges (the boat sets off beside it), or
 * (Thornwild) from any shore.
 * Leave `to` out to ask only whether it could embark somewhere from here.
 */
export function canEmbark(s: OwState, unitId: string, to?: Vec): string | null {
  const u = s.units[unitId];
  if (!u || !canActOw(s, u)) return 'not your unit';
  if (u.embarked) return 'already afloat';
  const d = unitDef(u);
  if (d.air || (d.domain ?? 'ground') !== 'ground' || u.demon) return `${d.name} can't embark`;
  if (u.movesLeft <= 0) return 'no movement left';
  const price = embarkCostOf(unitDef(u));
  if ((s.mana[u.owner] ?? 0) < price) return `embarking costs ${price} mana`;
  const anywhere = factionOf(s.factions?.[u.owner]).embark === 'anywhere';
  const bridges = anywhere ? [] : launchBridges(s, u);
  if (!anywhere && !bridges.length) return 'stand on one of your bridges to embark';
  if (!to) return null;
  if (dist(u.pos, to) > 2 * d.radius + EMBARK_REACH) return 'too far from the water';
  if (
    !anywhere &&
    !bridges.some((sp) => distToSegment(to, sp.a, sp.b) - BRIDGE_HALF_WIDTH - d.radius <= EMBARK_REACH)
  )
    return 'stand on one of your bridges to embark';
  if (!siteClear(s, to, d.radius, undefined, true, u.id)) return 'no room on the water there';
  return null;
}

/** Spots on the water where this unit could embark right now (for bots and hints). */
export function embarkSpots(s: OwState, unitId: string): Vec[] {
  const u = s.units[unitId];
  if (!u || canEmbark(s, unitId) !== null) return [];
  const r = unitDef(u).radius;
  const spots: Vec[] = [];
  for (const ring of [2 * r + 4, 2 * r + EMBARK_REACH / 2, 2 * r + EMBARK_REACH - 2])
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const p = roundVec({ x: u.pos.x + ring * Math.cos(a), y: u.pos.y + ring * Math.sin(a) });
      if (!canEmbark(s, unitId, p) && spots.every((q) => dist(q, p) >= r)) spots.push(p);
    }
  return spots;
}

/** Why this embarked unit can't come ashore at `to`, or null if it can. Any shore will do. */
export function canLand(s: OwState, unitId: string, to: Vec): string | null {
  const u = s.units[unitId];
  if (!u || !canActOw(s, u)) return 'not your unit';
  if (!u.embarked) return 'not afloat';
  const r = unitDef(u).radius;
  if (dist(u.pos, to) > 2 * r + EMBARK_REACH) return 'too far from the shore';
  if (!siteClear(s, to, r, undefined, false, u.id)) return 'no room to land there';
  return null;
}

/** Spots ashore where this embarked unit could land right now (for bots and hints). */
export function landSpots(s: OwState, unitId: string): Vec[] {
  const u = s.units[unitId];
  if (!u?.embarked || !canActOw(s, u)) return [];
  const r = unitDef(u).radius;
  const spots: Vec[] = [];
  for (const ring of [2 * r + 4, 2 * r + EMBARK_REACH / 2, 2 * r + EMBARK_REACH - 2])
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const p = roundVec({ x: u.pos.x + ring * Math.cos(a), y: u.pos.y + ring * Math.sin(a) });
      if (!canLand(s, unitId, p) && spots.every((q) => dist(q, p) >= r)) spots.push(p);
    }
  return spots;
}

/** `a` strikes `b`, and takes any strike back. */
function strike(s: OwState, a: OwUnit, b: Target, events: OwEvent[]): void {
  const p = previewAttack(s, a, b.id)!;
  const splashed = unitDef(a).keywords.includes('splash') ? splashTargets(s, a, b) : [];
  // Striking from the trees gives a camouflaged unit away (until it moves again).
  if (camouflaged(s, a)) a.revealed = true;
  hurt(s, b.id, p.damage);
  a.hp -= p.retaliation;
  a.hasAttacked = true;
  const kw = unitDef(a).keywords;
  // Move-then-act: attacking ends movement, unless Dash (keep it) or Escape (a fresh half move).
  if (kw.includes('escape')) a.movesLeft = Math.round(unitDef(a).move / 2);
  else if (!kw.includes('dash')) a.movesLeft = 0;
  events.push({
    t: 'attacked',
    attackerId: a.id,
    targetId: b.id,
    damage: p.damage,
    killed: hpOf(s, b.id) <= 0,
    retaliation: p.retaliation,
    attackerKilled: a.hp <= 0,
  });
  for (const o of splashed) {
    const dmg = damage(a, o, SPLASH_FACTOR);
    hurt(s, o.id, dmg);
    const killed = hpOf(s, o.id) <= 0;
    events.push({ t: 'splashed', unitId: o.id, damage: dmg, killed });
    if (killed) removeTarget(s, o.id, events);
  }
  const killedTarget = hpOf(s, b.id) <= 0;
  if (killedTarget) removeTarget(s, b.id, events);
  if (a.hp <= 0) removeTarget(s, a.id, events);
  // Persist: a kill earns another attack.
  else if (killedTarget && kw.includes('persist')) a.hasAttacked = false;
  if (kw.includes('burn')) light(s, a.owner, b.pos, events);
}

const fail = (error: string): OwApplyResult => ({ ok: false, error });

export function applyOwCommand(
  input: OwState,
  cmd: OwCommand,
  opts: { inPlace?: boolean } = {},
): OwApplyResult {
  if (input.status !== 'playing') return fail('game over');
  const s = opts.inPlace ? input : cloneOwState(input);
  const events: OwEvent[] = [];
  switch (cmd.type) {
    case 'moveAttack': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer) return fail('not your unit');
      const version = s.version; // one command, one version step
      const t = targetOf(s, cmd.targetId);
      if (u && t && !inRange(u, t)) {
        const to = approachSpot(s, u, cmd.targetId);
        if (!to) return fail("can't get in range this turn");
        const m = applyOwCommand(s, { type: 'move', unitId: u.id, to }, { inPlace: true });
        if (!m.ok) return m;
        events.push(...m.events);
        if (!s.units[u.id] || s.status !== 'playing') break; // burned to death on the way
      }
      const a = applyOwCommand(
        s,
        { type: 'attack', unitId: cmd.unitId, targetId: cmd.targetId },
        { inPlace: true },
      );
      if (!a.ok) return a;
      events.push(...a.events);
      s.version = version;
      break;
    }
    case 'move': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer) return fail('not your unit');
      if (u.movesLeft <= 0) return fail('no movement left');
      const plan = planMove(s, u, roundVec(cmd.to));
      if (!plan) return fail('cannot reach there');
      clearOrder(u); // moving by hand replaces any standing order (and any queued job)
      delete u.queued;
      u.pos = roundVec(cmd.to);
      delete u.revealed;
      u.movesLeft = Math.max(0, Math.round((u.movesLeft - plan.cost) * 100) / 100);
      u.movedThisTurn = true;
      u.fortified = false;
      events.push({ t: 'moved', unitId: u.id, path: plan.path.map(roundVec), cost: plan.cost });
      crustAlong(s, u, plan.path, events);
      burnAlong(s, u, plan.path, events);
      break;
    }
    case 'attack': {
      const a = s.units[cmd.unitId];
      if (!a || a.owner !== s.activePlayer) return fail('not your unit');
      const b = targetOf(s, cmd.targetId);
      if (!b || b.owner === a.owner) return fail('no such enemy');
      if (a.hasAttacked) return fail('already attacked this turn');
      if (!attackableTargets(s, a).some((t) => t.id === b.id)) return fail('target out of range');
      strike(s, a, b, events);
      break;
    }
    case 'scorch': {
      const u = s.units[cmd.unitId];
      const why = u ? canScorch(s, u, cmd.pos) : 'not your unit';
      if (why) return fail(why);
      u!.hasAttacked = true;
      u!.movesLeft = 0;
      events.push({ t: 'scorched', unitId: u!.id, pos: roundVec(cmd.pos) });
      light(s, u!.owner, cmd.pos, events);
      break;
    }
    case 'build': {
      const plan = planBuild(s, cmd.unitId, cmd.defId, cmd.pos);
      if (!plan.ok) return fail(plan.error);
      const u = s.units[cmd.unitId]!;
      delete u.queued;
      startBuild(s, u, cmd.defId, plan, events);
      break;
    }
    case 'train': {
      const why = canTrain(s, cmd.buildingId, cmd.defId, cmd.pos);
      if (why) return fail(why);
      const b = s.buildings[cmd.buildingId]!;
      const d = UNIT_DEFS[cmd.defId]!;
      const spot = cmd.pos ? roundVec(cmd.pos) : trainSpot(s, b, cmd.defId)!;
      b.trainedThisTurn = true;
      const u = addUnit(s, b.owner, cmd.defId, spot, true);
      events.push({ t: 'trained', unitId: u.id, defId: cmd.defId, buildingId: b.id, cost: d.cost });
      let cost = d.cost;
      // A batch (Thralls come in pairs): the rest stand beside the first (where it was put, if a
      // spot was picked), else by the trainer, room allowing.
      for (let i = 1; i < (d.batch ?? 1); i++) {
        const next = (cmd.pos ? spotNear(s, spot, d.radius, cmd.defId) : null) ?? trainSpot(s, b, cmd.defId);
        if (!next) break;
        const more = addUnit(s, b.owner, cmd.defId, next, true);
        events.push({ t: 'trained', unitId: more.id, defId: cmd.defId, buildingId: b.id, cost: d.cost });
        cost += d.cost;
      }
      s.mana[b.owner] = (s.mana[b.owner] ?? 0) - cost;
      break;
    }
    case 'trainFrom': {
      const why = canTrainFrom(s, cmd.unitId, cmd.defId, cmd.pos);
      if (why) return fail(why);
      callUp(s, s.units[cmd.unitId]!, cmd.defId, events, cmd.pos);
      break;
    }
    case 'queue': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer || s.status !== 'playing') return fail('not your unit');
      const why = canQueue(s, u, cmd.defId, cmd.pos);
      if (typeof why === 'string') return fail(why);
      u.queued = { defId: cmd.defId, pos: why.pos };
      u.orderedAt = s.orders = (s.orders ?? 0) + 1;
      if (dist(why.approach, u.pos) >= 1) u.order = why.approach;
      else clearOrder(u);
      events.push({ t: 'queued', unitId: u.id, defId: cmd.defId, pos: why.pos });
      // Already close enough (and paid up)? Then it starts now.
      runQueued(s, u, events);
      break;
    }
    case 'forage': {
      const u = s.units[cmd.unitId];
      if (!u || !canForage(s, u)) return fail('foraging needs an Elder in a forest that has not acted');
      u.hasAttacked = true;
      events.push({ t: 'foraged', unitId: u.id, player: u.owner, food: FORAGE_FOOD });
      break;
    }
    case 'rite': {
      const u = s.units[cmd.unitId];
      if (!u) return fail('not your unit');
      const plan = planRite(s, u);
      if (!plan.ok) return fail(plan.error);
      s.mana[u.owner] = (s.mana[u.owner] ?? 0) - RITE_COST;
      u.hasAttacked = true;
      u.movesLeft = 0;
      const rite = { id: `r${s.nextId++}`, owner: u.owner, pos: plan.pos };
      s.rites = [...(s.rites ?? []), rite];
      events.push({ t: 'riteBegun', riteId: rite.id, owner: u.owner, pos: rite.pos, cost: RITE_COST });
      break;
    }
    case 'heal': {
      const u = s.units[cmd.unitId];
      if (!u || !canActOw(s, u)) return fail('not your unit');
      if (!unitDef(u).keywords.includes('heal') || u.hasAttacked) return fail('cannot heal now');
      const healed = healTargets(s, u).map((o) => {
        const amount = Math.min(HEAL_AMOUNT, unitDef(o).hp - o.hp);
        o.hp += amount;
        return { unitId: o.id, amount };
      });
      if (healed.length === 0) return fail('nobody nearby needs healing');
      u.hasAttacked = true;
      events.push({ t: 'healed', unitId: u.id, healed });
      break;
    }
    case 'convert': {
      const u = s.units[cmd.unitId];
      if (!u || !canActOw(s, u)) return fail('not your unit');
      const target = convertTargets(s, u).find((o) => o.id === cmd.targetId);
      if (!target) return fail('cannot convert that');
      const from = target.owner;
      target.owner = u.owner;
      target.hasAttacked = true;
      target.movesLeft = 0;
      target.fortified = false;
      u.hasAttacked = true;
      u.movesLeft = 0;
      events.push({ t: 'converted', unitId: u.id, targetId: target.id, from, to: u.owner });
      break;
    }
    case 'embark': {
      const to = roundVec(cmd.to);
      const why = canEmbark(s, cmd.unitId, to);
      if (why) return fail(why);
      const u = s.units[cmd.unitId]!;
      clearOrder(u);
      delete u.queued;
      takeToWater(s, u, to, events);
      break;
    }
    case 'land': {
      const to = roundVec(cmd.to);
      const why = canLand(s, cmd.unitId, to);
      if (why) return fail(why);
      const u = s.units[cmd.unitId]!;
      // Landing takes the rest of its move, but it can still strike from the beach.
      clearOrder(u);
      comeAshore(s, u, to, events);
      break;
    }
    case 'order': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer) return fail('not your unit');
      if (!canGetTo(s, u, roundVec(cmd.to))) return fail('no way to get there');
      clearOrder(u);
      u.order = roundVec(cmd.to);
      u.orderedAt = s.orders = (s.orders ?? 0) + 1;
      events.push({ t: 'orderSet', unitId: u.id, to: u.order });
      break;
    }
    case 'groupOrder': {
      const ids = [...new Set(cmd.unitIds)];
      const units = ids.map((id) => s.units[id]).filter((u): u is OwUnit => !!u);
      if (units.length !== ids.length || units.some((u) => u.owner !== s.activePlayer))
        return fail('not your unit');
      const spots = formationSpots(s, units, roundVec(cmd.to));
      const group = (s.orders = (s.orders ?? 0) + 1);
      const sent = new Set<string>();
      for (const u of units) {
        const to = spots.get(u.id)!;
        if (!canGetTo(s, u, to)) continue;
        clearOrder(u);
        delete u.queued;
        u.order = to;
        u.group = group;
        u.orderedAt = group;
        sent.add(u.id);
        events.push({ t: 'orderSet', unitId: u.id, to });
      }
      if (!sent.size) return fail('no way to get there');
      // They set off now, together (and walk on at the end of each turn until they're there).
      runOrders(s, events, sent);
      break;
    }
    case 'cancelOrder': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer) return fail('not your unit');
      if (!u.order && !u.queued) return fail('no order to cancel');
      clearOrder(u);
      delete u.queued;
      break;
    }
    case 'endTurn': {
      // Standing orders run first (if the match didn't already run them on entering Hell).
      runOrders(s, events);
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer) continue;
        u.fortified = !u.movedThisTurn;
      }
      // Ground units ending their turn on an enemy rift claim break it.
      for (const c of s.claims ?? []) {
        if (c.owner === s.activePlayer) continue;
        const stomped = Object.values(s.units).some(
          (u) => u.owner === s.activePlayer && !unitDef(u).air && dist(u.pos, c.pos) <= RIFT_HOLD_RADIUS,
        );
        if (stomped) {
          s.claims = (s.claims ?? []).filter((x) => x !== c);
          events.push({ t: 'claimBroken', owner: c.owner, pos: c.pos });
        }
      }
      // Ground units ending their turn on an enemy Rite break it.
      for (const r of s.rites ?? []) {
        if (r.owner === s.activePlayer) continue;
        const stomped = Object.values(s.units).some(
          (u) => u.owner === s.activePlayer && !unitDef(u).air && dist(u.pos, r.pos) <= RITE_BREAK_RADIUS,
        );
        if (stomped) {
          s.rites = (s.rites ?? []).filter((x) => x.id !== r.id);
          events.push({ t: 'riteBroken', riteId: r.id, owner: r.owner });
        }
      }
      // Burn: ground units ending their turn in fire take damage, whoever lit it (careless
      // Pyromancers burn their own side too), unless walking through a fire burned them already.
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer) continue;
        burnUnit(s, u, firesAt(s, u.pos, unitDef(u).radius), events);
        delete u.burned;
      }
      if (s.status !== 'playing') break;
      // Demons this player let loose take their turn now.
      demonsAct(s, s.activePlayer, events);
      if (s.status !== 'playing') break;
      const idx = s.playerOrder.indexOf(s.activePlayer);
      const next = (idx + 1) % s.playerOrder.length;
      s.activePlayer = s.playerOrder[next] ?? s.activePlayer;
      if (next === 0) s.turn++;
      const pid = s.activePlayer;
      events.push({ t: 'turnStarted', turn: s.turn, player: pid });
      // Your fires burn down at the start of your turn.
      s.burns = (s.burns ?? [])
        .map((f) => (f.owner === pid ? { ...f, turnsLeft: f.turnsLeft - 1 } : f))
        .filter((f) => f.turnsLeft > 0);
      for (const u of Object.values(s.units)) {
        if (u.owner !== pid) continue;
        // A Pact demon's time is up: it breaks free, and acts after this player's turns from now on.
        if (u.pact && s.turn >= u.pact.until) {
          delete u.pact;
          u.owner = DEMON;
          u.demon = { ...(u.demon ?? {}), releasedBy: pid };
          events.push({ t: 'demonFree', unitId: u.id, from: pid });
          continue;
        }
        u.movesLeft = unitDef(u).move;
        u.hasAttacked = false;
        u.movedThisTurn = false;
      }
      for (const b of Object.values(s.buildings)) {
        if (b.owner !== pid) continue;
        // Lava crust cools and sinks: gone at the start of its last turn.
        if (b.expires !== undefined) {
          b.expires--;
          if (b.expires <= 0 && s.buildings[b.id]) {
            events.push({ t: 'crustSank', buildingId: b.id });
            removeTarget(s, b.id, events);
          }
          continue;
        }
        b.trainedThisTurn = false;
        if (b.remaining > 0) {
          b.remaining--;
          if (b.remaining === 0) {
            if (b.span) {
              s.map.bridges = [
                ...(s.map.bridges ?? []),
                { id: b.id, a: b.span.a, b: b.span.b, halfWidth: BRIDGE_HALF_WIDTH },
              ];
            }
            events.push({ t: 'buildingFinished', buildingId: b.id, defId: b.defId, owner: pid });
          }
        }
      }
      // No Overworld income: all mana comes from Hell.
      updateClaims(s, pid, events);
      break;
    }
    default:
      return fail('unknown command');
  }
  s.version++;
  return { ok: true, state: s, events };
}

/** Rough "where can the enemy hit next turn" zones: move + range around each enemy unit. */
export function threatZones(s: OwState, viewer: string): { pos: Vec; r: number }[] {
  return Object.values(s.units)
    .filter((u) => u.owner !== viewer && unitDef(u).attack > 0)
    .map((u) => {
      const d = unitDef(u);
      return { pos: u.pos, r: d.move + d.range + d.radius };
    });
}
