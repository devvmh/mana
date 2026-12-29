/**
 * The Chimera: a new random faction for every series of games, to check that the cost formula
 * prices features fairly. It's composed, not borrowed: one of two chassis (with buildings: a
 * Hall, a Builder, a barracks, an Aerie and the rest; or without: Elders call units up), five
 * random fighters priced by the formula, a carrier, and faction traits each drawn on their own.
 * Its starting army is drawn from its own fighters, worth the same as a real faction's start.
 * If the formula is right, no feature should predict whether a Chimera wins.
 */
import {
  CINDER,
  CONCORD,
  type FactionData,
  registerFaction,
  THORNWILD,
  UNIT_DEFS,
  type UnitDef,
} from '@mana/engine';
import { COMBAT_KEYWORDS, type CostFormula, formulaCost } from './costs.ts';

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

/** The two chassis: a faction with buildings (a Hall, a Builder) or without (Elders call units up). */
export const CHASSIS = ['buildings', 'none'] as const;
export type Chassis = (typeof CHASSIS)[number];

/** Every full game starts worth this much: army, mana, helpers and the Hall (or no buildings). */
const START_VALUE = 72;
const HALL_VALUE = 6;

/** A part copied from a real faction under a Chimera id (a Builder, an Elder, a Raft, a building). */
const part = <T extends { id: string }>(xs: readonly T[], find: (x: T) => boolean, id: string): T => ({
  ...structuredClone(xs.find(find)!),
  id,
});

/** A fresh Chimera from a seed: registered as faction 'chimera', ready for newMatch. */
export function makeChimera(
  seed: string,
  f: CostFormula,
  opts: { chassis?: string[]; boats?: boolean } = {},
): { data: FactionData; features: ChimeraFeatures } {
  const r = rand(seed);
  const chassis = pick(r, (opts.chassis ?? CHASSIS) as readonly Chassis[]);
  const buildingsChassis = chassis === 'buildings';
  // Fighters: four on the ground and a flier, all random, priced by the formula.
  const ground = [0, 1, 2, 3].map((i) => randomUnit(r, `chi-u${i}`, 'ground', f));
  const flier = randomUnit(r, 'chi-u4', 'air', f);
  const fighters = [...ground, flier];
  const g = ground.map((u) => u.id);
  // A carrier, so water maps can be crossed: a Raft (launched from a Bridge, or called up by an Elder).
  const carrier = { ...part(CINDER.units, (u) => u.id === 'cin-raft', 'chi-carrier'), name: 'Raft' };
  const sov: UnitData = {
    ...part(CONCORD.units, (u) => !!u.sovereign, 'chi-sovereign'),
    name: 'Chimera Sovereign',
    keywords: [],
    trains: [],
  };
  delete sov.vsBuildings;
  const units: UnitData[] = [sov, ...fighters, carrier];
  let buildings: FactionData['buildings'] = [];
  let helper: UnitData;
  if (buildingsChassis) {
    helper = { ...part(CONCORD.units, (u) => !!u.builder, 'chi-builder'), name: 'Builder' };
    delete helper.vsBuildings;
    const role = (r0: string, trains: string[]) => ({
      ...part(CONCORD.buildings ?? [], (b) => b.role === r0, `chi-${r0}`),
      ...(trains.length ? { trains } : {}),
    });
    buildings = [
      role('hall', ['chi-builder', g[0]!, g[1]!]),
      role('barracks', g),
      role('aerie', [flier.id]),
      role('granary', []),
      role('riftStone', []),
      { ...role('riftAnchor', []), upgradeOf: 'chi-riftStone' },
      role('bridge', [carrier.id]),
    ];
  } else {
    // No buildings: the Sovereign calls up Elders (and a few fighters), Elders the rest.
    helper = { ...part(THORNWILD.units, (u) => u.id === 'thorn-elder', 'chi-elder'), name: 'Elder' };
    helper.trains = [...g, carrier.id];
    sov.trains = ['chi-elder', g[3]!, flier.id];
  }
  units.push(helper);
  // Faction traits, each drawn independently. (No buildings means no Rift Anchor: the Rite is its
  // second gate, so it always claims rifts.)
  const traits = {
    forestGuard: r() < 0.5 ? 1 : 0,
    pact: r() < 0.25,
    claimsRifts: !buildingsChassis || r() < 0.2,
    strideForest: r() < 0.25,
    strideBeach: r() < 0.25,
    strideWater: r() < 0.25,
    delverMove2: r() < 0.25,
    hellsworn: r() < 0.25,
    offering: r() < 0.25,
    cleansing: r() < 0.25,
    wanderingGate: r() < 0.25,
  };
  if (traits.claimsRifts) sov.keywords = [...(sov.keywords ?? []), 'rite'];
  // Pricing boats: the carrier at a random price, 3 to 20 mana, or (one time in four) none at all,
  // so a fit can find the price where it's worth its cost.
  const boatFeatures: ChimeraFeatures = {};
  if (opts.boats) {
    if (r() < 0.25) {
      for (const b of buildings) b.trains = (b.trains ?? []).filter((t) => t !== carrier.id);
      for (const u of units) u.trains = (u.trains ?? []).filter((t) => t !== carrier.id);
      boatFeatures.boat = 0;
    } else {
      carrier.cost = Math.round(Math.exp(Math.log(3) + r() * (Math.log(20) - Math.log(3))));
      boatFeatures.boat = 1;
      boatFeatures.boatCost = carrier.cost;
    }
  }
  // An even start, like the real factions: random fighters up to the budget, the rest as mana.
  const budget = START_VALUE - HALL_VALUE - helper.cost;
  const battle: string[] = [];
  let spent = 0;
  for (let misses = 0; misses < 6;) {
    const u = pick(r, fighters);
    if (spent + u.cost <= budget - 2) {
      battle.push(u.id);
      spent += u.cost;
    } else misses++;
  }
  const data: FactionData = {
    ...structuredClone(CONCORD),
    id: 'chimera',
    name: 'Chimera',
    blurb: `Generated from ${seed}, ${buildingsChassis ? 'with buildings' : 'without buildings'}.`,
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
      mana: budget - spent,
      home: 'land',
      ...(buildingsChassis ? { hall: { defId: 'chi-hall', dx: -150, dy: 0 } } : {}),
      army: [
        { defId: 'chi-sovereign', dx: -60, dy: 0 },
        { defId: helper.id, dx: -90, dy: -80 },
      ],
      battle,
    },
    hell: {
      delverMove: traits.delverMove2 ? 2 : null,
      hellsworn: traits.hellsworn,
      offering: traits.offering,
      cleansing: traits.cleansing,
      wanderingGate: traits.wanderingGate,
    },
  };
  registerFaction(data);
  const features: ChimeraFeatures = {
    buildings: buildingsChassis ? 1 : 0,
    ...Object.fromEntries(Object.entries(traits).map(([k, v]) => [k, Number(v)])),
    startMana: budget - spent,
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
 * light ridge and bootstrap errors. The without-buildings chassis is the baseline. A feature's
 * effect is how much having it (or, for shares and mana, one unit more of it) moves the score.
 */
export function fitChimeras(rows: ChimeraRow[], boots = 200) {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r.features)))].sort();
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
