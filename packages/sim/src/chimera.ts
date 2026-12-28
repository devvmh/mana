/**
 * The Chimera: a new random faction for every series of games, to check that the cost formula
 * prices features fairly. It takes one real faction's chassis (buildings, economy, Builder,
 * Sovereign and helpers like Elders and Fishing Boats), swaps every fighting unit for a random one
 * in the same slot (same building, same call-up list, same place in the starting army; ships stay
 * ships, fliers stay fliers), draws random faction traits, and prices each unit by the formula.
 * If the formula is right, no feature should predict whether a Chimera wins.
 */
import {
  CINDER,
  CONCORD,
  type FactionData,
  registerFaction,
  THORNWILD,
  TIDECOURT,
  UNIT_DEFS,
  type UnitDef,
} from '@mana/engine';
import { COMBAT_KEYWORDS, type CostFormula, formulaCost } from './costs.ts';

export const CHASSIS: Record<string, FactionData> = {
  concord: CONCORD,
  cinder: CINDER,
  tidecourt: TIDECOURT,
  thornwild: THORNWILD,
};

/** mulberry32: a small seeded random source. */
export function rand(seed: string): () => number {
  let h = 1779033703;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

type UnitData = FactionData['units'][number];

/** A random fighter. `kind` keeps its slot's element: a ship, a flier, or anything on the ground. */
export function randomUnit(
  r: () => number,
  id: string,
  kind: 'ground' | 'air' | 'naval',
  f: CostFormula,
): UnitData {
  const air = kind === 'air';
  const naval = kind === 'naval';
  const ranged = !air && r() < 0.4;
  const hp = Math.round(Math.exp(Math.log(2) + r() * (Math.log(30) - Math.log(2))));
  const attack = 2 + Math.floor(r() * 7);
  const move = Math.round(air ? 300 + r() * 120 : naval ? 200 + r() * 120 : 140 + r() * 140);
  const range = ranged ? 120 + Math.round(r() * 140) : 6 + Math.floor(r() * 4);
  const attackType = ranged
    ? pick(r, ['ranged', 'magic', 'siege', 'antiair'] as const)
    : air
      ? 'magic'
      : pick(r, ['melee', 'melee', 'magic'] as const);
  const armor = air ? 'air' : hp >= 15 && r() < 0.7 ? 'heavy' : pick(r, ['light', 'heavy'] as const);
  const allowed = COMBAT_KEYWORDS.filter((k) => {
    if ((k === 'splash' || k === 'burn' || k === 'stiff') && !ranged) return false;
    if ((k === 'fortify' || k === 'camouflage' || k === 'flammable') && (air || naval)) return false;
    if (k === 'swarm' && hp > 8) return false;
    if (k === 'dash' && ranged) return false;
    return true;
  });
  const keywords: UnitData['keywords'] = [];
  for (let n = Math.floor(r() * 3); n > 0; n--) {
    const k = pick(r, allowed);
    if (!keywords.includes(k)) keywords.push(k);
  }
  const stats = { hp, attack, move, range, air, armor, keywords } as Pick<
    UnitDef,
    'hp' | 'attack' | 'move' | 'range' | 'air' | 'armor' | 'keywords'
  >;
  return {
    id,
    name: `Chimera ${id.split('-').pop()}`,
    glyph: 'C',
    radius: Math.max(9, Math.min(18, Math.round(9 + hp * 0.3))),
    hp,
    move,
    range,
    attack,
    attackType,
    armor,
    air,
    domain: naval ? 'naval' : 'ground',
    keywords,
    bulky: false,
    sovereign: false,
    builder: false,
    trains: [],
    cost: Math.max(1, Math.round(formulaCost(f, stats) * (f.chimeraScale ?? 1))),
    foodBonus: 0,
    foodCap: 0,
    blurb: '',
  };
}

const fights = (u: UnitData) =>
  u.attack > 0 &&
  !u.builder &&
  !u.sovereign &&
  !(u.trains ?? []).length &&
  !(u.keywords ?? []).includes('carry');

/** What a Chimera drew: the regression's inputs. */
export type ChimeraFeatures = Record<string, number>;

/** A fresh Chimera from a seed: registered as faction 'chimera', ready for newMatch. */
export function makeChimera(
  seed: string,
  f: CostFormula,
  opts: { chassis?: string[]; boats?: boolean } = {},
): { data: FactionData; features: ChimeraFeatures } {
  const r = rand(seed);
  const chassisId = pick(r, opts.chassis ?? Object.keys(CHASSIS));
  const base = structuredClone(CHASSIS[chassisId]!) as FactionData;
  const pre = base.units[0]!.id.split('-')[0]!;
  const rename = (id: string) => `chi-${id.slice(pre.length + 1)}`;
  // Every fighter becomes a random unit in the same slot.
  const swap = new Map<string, string>();
  const units: UnitData[] = [];
  let n = 0;
  for (const u of base.units) {
    if (!fights(u)) {
      units.push({ ...u, id: rename(u.id), trains: (u.trains ?? []).map((t) => t) });
      continue;
    }
    const kind = u.air ? 'air' : u.domain === 'naval' ? 'naval' : 'ground';
    const id = `chi-u${n++}`;
    swap.set(u.id, id);
    units.push(randomUnit(r, id, kind, f));
  }
  const map = (id: string) => swap.get(id) ?? rename(id);
  for (const u of units) u.trains = (u.trains ?? []).map(map);
  const buildings = (base.buildings ?? []).map((b) => ({
    ...b,
    id: rename(b.id),
    trains: (b.trains ?? []).map(map),
    ...(b.upgradeOf ? { upgradeOf: rename(b.upgradeOf) } : {}),
  }));
  // Faction traits, each drawn independently.
  const traits = {
    forestGuard: r() < 0.5 ? 1 : 0,
    pact: r() < 0.25,
    claimsRifts: chassisId === 'thornwild' || r() < 0.2,
    strideForest: r() < 0.25,
    strideBeach: r() < 0.25,
    strideWater: r() < 0.25,
    delverMove2: r() < 0.25,
    hellsworn: r() < 0.25,
    offering: r() < 0.25,
    cleansing: r() < 0.25,
  };
  // Pricing boats: the chassis keeps its carrier (Raft, Galley) at a random price, 3 to 20 mana,
  // or (one time in four) goes without, so a fit can find the price where it's worth its cost.
  const boatFeatures: ChimeraFeatures = {};
  const boat = opts.boats ? units.find((u) => (u.keywords ?? []).includes('carry')) : undefined;
  if (boat) {
    if (r() < 0.25) {
      for (const b of buildings) b.trains = b.trains.filter((t) => t !== boat.id);
      for (const u of units) u.trains = (u.trains ?? []).filter((t) => t !== boat.id);
      boatFeatures[`boat:${chassisId}`] = 0;
    } else {
      boat.cost = Math.round(Math.exp(Math.log(3) + r() * (Math.log(20) - Math.log(3))));
      boatFeatures[`boat:${chassisId}`] = 1;
      boatFeatures[`boatCost:${chassisId}`] = boat.cost;
    }
  }
  const sov = units.find((u) => u.sovereign)!;
  if (traits.claimsRifts && !(sov.keywords ?? []).includes('rite'))
    sov.keywords = [...(sov.keywords ?? []), 'rite'];
  const data: FactionData = {
    ...base,
    id: 'chimera',
    name: 'Chimera',
    blurb: `Generated from ${seed} on the ${chassisId} chassis.`,
    units,
    buildings,
    forestGuard: traits.forestGuard,
    pact: traits.pact,
    claimsRifts: traits.claimsRifts,
    stride: [
      ...(traits.strideForest ? (['forest'] as const) : []),
      ...(traits.strideBeach ? (['beach'] as const) : []),
      ...(traits.strideWater ? (['water'] as const) : []),
    ],
    start: {
      ...base.start,
      ...(base.start.hall ? { hall: { ...base.start.hall, defId: rename(base.start.hall.defId) } } : {}),
      army: base.start.army.map((a) => ({ ...a, defId: map(a.defId) })),
      ...(base.start.battle ? { battle: base.start.battle.map(map) } : {}),
      ...(base.start.troops ? { troops: base.start.troops.map(map) } : {}),
    },
    hell: {
      ...base.hell,
      delverMove: traits.delverMove2 ? 2 : null,
      hellsworn: traits.hellsworn,
      offering: traits.offering,
      cleansing: traits.cleansing,
    },
  };
  registerFaction(data);
  const fighters = units.filter(fights);
  const startMana = base.start.army.reduce((t, a) => t + (UNIT_DEFS[map(a.defId)]?.cost ?? 0), 0);
  const features: ChimeraFeatures = {
    [`chassis:${chassisId}`]: 1,
    ...Object.fromEntries(Object.entries(traits).map(([k, v]) => [k, Number(v)])),
    startMana,
    ...Object.fromEntries(
      COMBAT_KEYWORDS.map((k) => [
        `kw:${k}`,
        fighters.filter((u) => (u.keywords ?? []).includes(k)).length / fighters.length,
      ]),
    ),
    ranged: fighters.filter((u) => u.range > 100).length / fighters.length,
    heavy: fighters.filter((u) => u.armor === 'heavy').length / fighters.length,
    ...boatFeatures,
  };
  return { data, features };
}

/** A pool of random fighters for the cost skirmishes (faction 'chipool', ids chp-0…), to price keywords. */
export function registerPool(seed: string, count: number, f: CostFormula): string[] {
  const r = rand(seed);
  const units: UnitData[] = [];
  for (let i = 0; i < count; i++) units.push(randomUnit(r, `chp-${i}`, i % 10 === 9 ? 'air' : 'ground', f));
  // A Sovereign that can call them all up, so the pool is a valid faction (it never plays a match).
  const sov = {
    ...structuredClone(CONCORD.units.find((u) => u.sovereign)!),
    id: 'chp-sovereign',
    trains: units.map((u) => u.id),
  };
  registerFaction({
    ...structuredClone(CONCORD),
    id: 'chipool',
    name: 'Chimera pool',
    units: [sov, ...units],
    buildings: [],
    start: { mana: 0, home: 'land', army: [{ defId: 'chp-sovereign', dx: 0, dy: 0 }] },
  });
  return units.map((u) => u.id);
}

/** Solve a small dense linear system (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c || M[c]![c] === 0) continue;
      const q = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= q * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

export type ChimeraRow = {
  seed: string;
  features: ChimeraFeatures;
  wins: number;
  draws: number;
  games: number;
};

/**
 * Linear model of a Chimera's score (wins + half the draws, over games) on what it drew, with a
 * light ridge and bootstrap errors. The Skyhold (concord) chassis is the baseline. A feature's
 * effect is how much having it (or, for shares and mana, one unit more of it) moves the score.
 */
export function fitChimeras(rows: ChimeraRow[], boots = 200) {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r.features)))]
    .filter((n) => n !== 'chassis:concord')
    .sort();
  const X = rows.map((r) => [1, ...names.map((n) => r.features[n] ?? 0)]);
  const y = rows.map((r) => (r.wins + r.draws / 2) / r.games);
  const fit = (idx: number[]) => {
    const p = names.length + 1;
    const A = Array.from({ length: p }, (_, i) =>
      Array.from(
        { length: p },
        (_, j) => idx.reduce((t, k) => t + X[k]![i]! * X[k]![j]!, 0) + (i === j && i > 0 ? 0.5 : 0),
      ),
    );
    const b = Array.from({ length: p }, (_, i) => idx.reduce((t, k) => t + X[k]![i]! * y[k]!, 0));
    return solve(A, b);
  };
  const all = rows.map((_, i) => i);
  const beta = fit(all);
  const r = rand('boot');
  const samples = Array.from({ length: boots }, () => fit(all.map(() => Math.floor(r() * rows.length))));
  const se = beta.map((_, j) => {
    const v = samples.map((s) => s[j]!);
    const m = v.reduce((t, x) => t + x, 0) / v.length;
    return Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / (v.length - 1));
  });
  return {
    mean: y.reduce((t, v) => t + v, 0) / y.length,
    effects: names.map((feature, i) => ({ feature, effect: beta[i + 1]!, se: se[i + 1]! })),
  };
}
