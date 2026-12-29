/**
 * The Chimera: a new random faction for every series of games, to check that the cost formula
 * prices features fairly. It's composed, not borrowed: one of two chassis (with buildings: a
 * Hall, a Builder, a barracks, an Aerie and the rest; or without: Elders call units up), five
 * random fighters priced by the formula, and faction traits each drawn on their own.
 * Its starting army is drawn from its own fighters, worth the same as a real faction's start.
 * If the formula is right, no feature should predict whether a Chimera wins.
 */
import { CONCORD, type FactionData, registerFaction, THORNWILD } from '@mana/engine';
import { COMBAT_KEYWORDS, type CostFormula, features, FORMULA_FEATURES, formulaCost } from './costs.ts';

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
  kind: 'ground' | 'air' | 'naval' | 'amphibious',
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
  // Its own multipliers, now and then: flak, against anything on the water, against buildings.
  const vsAir = !air && r() < 0.2 ? Math.round((0.5 + r() * 2) * 10) / 10 : undefined;
  const vsNaval = r() < 0.2 ? Math.round((1 + r()) * 10) / 10 : undefined;
  const vsBuildings = r() < 0.15 ? Math.round((1.5 + r() * 2.5) * 10) / 10 : undefined;
  const domain = naval ? 'naval' : kind === 'amphibious' ? 'amphibious' : 'ground';
  const stats = {
    hp,
    attack,
    move,
    range,
    air,
    armor,
    keywords,
    attackType,
    domain,
    vsAir,
    vsNaval,
    vsBuildings,
  } as Parameters<typeof formulaCost>[1];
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
    domain,
    keywords,
    ...(vsAir !== undefined ? { vsAir } : {}),
    ...(vsNaval !== undefined ? { vsNaval } : {}),
    ...(vsBuildings !== undefined ? { vsBuildings } : {}),
    bulky: false,
    sovereign: false,
    builder: false,
    trains: [],
    cost: Math.max(0.5, Math.round(formulaCost(f, stats) * (f.chimeraScale ?? 1) * 2) / 2),
    foodBonus: 0,
    foodCap: 0,
    blurb: '',
  };
}

/** Formula terms the Chimera fit reports as averages over a Chimera's fighters. */
const NEW_TERMS = ['magic', 'siege', 'antiair', 'naval', 'amphibious', 'vsAir', 'vsNaval', 'ln vsBuildings'];
const featureStats = (u: UnitData) =>
  ({ ...u, air: !!u.air, keywords: u.keywords ?? [] }) as Parameters<typeof formulaCost>[1];
const featuresOf = (u: UnitData) => features(featureStats(u));

/** What a Chimera drew: the regression's inputs. */
export type ChimeraFeatures = Record<string, number>;

/** The two chassis: a faction with buildings (a Hall, a Builder) or without (Elders call units up). */
export const CHASSIS = ['buildings', 'none'] as const;
export type Chassis = (typeof CHASSIS)[number];

/** Every full game starts worth this much: army, mana, helpers and the Hall (or no buildings). */
const START_VALUE = 36;
const HALL_VALUE = 3;

/** A part copied from a real faction under a Chimera id (a Builder, an Elder, a Raft, a building). */
const part = <T extends { id: string }>(xs: readonly T[], find: (x: T) => boolean, id: string): T => ({
  ...structuredClone(xs.find(find)!),
  id,
});

/** A fresh Chimera from a seed: registered as faction 'chimera', ready for newMatch. */
export function makeChimera(
  seed: string,
  f: CostFormula,
  opts: { chassis?: string[] } = {},
): { data: FactionData; features: ChimeraFeatures } {
  const r = rand(seed);
  const chassis = pick(r, (opts.chassis ?? CHASSIS) as readonly Chassis[]);
  const buildingsChassis = chassis === 'buildings';
  // Fighters: four on the surface (now and then a ship or a swimmer) and a flier, all random,
  // priced by the formula. Each Chimera's prices are then nudged up or down together (up to
  // ±35%), so the fit can measure what a price change is worth in score.
  const surface = (): 'ground' | 'naval' | 'amphibious' => {
    const x = r();
    return x < 0.15 ? 'naval' : x < 0.3 ? 'amphibious' : 'ground';
  };
  const ground = [0, 1, 2, 3].map((i) => randomUnit(r, `chi-u${i}`, surface(), f));
  const flier = randomUnit(r, 'chi-u4', 'air', f);
  const fighters = [...ground, flier];
  const jitter = Math.exp((r() * 2 - 1) * 0.35);
  for (const u of fighters) u.cost = Math.max(0.5, Math.round(u.cost * jitter * 2) / 2);
  const g = ground.map((u) => u.id);
  // Ships launch from water: at the Bridge (with buildings), or from an Elder by the shore.
  const ships = ground.filter((u) => u.domain === 'naval').map((u) => u.id);
  const land = g.filter((id) => !ships.includes(id));
  const sov: UnitData = {
    ...part(CONCORD.units, (u) => !!u.sovereign, 'chi-sovereign'),
    name: 'Chimera Sovereign',
    keywords: [],
    trains: [],
  };
  delete sov.vsBuildings;
  // Water maps are crossed by embarking: from its Bridges, or (no buildings) from any shore.
  const units: UnitData[] = [sov, ...fighters];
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
      role('hall', ['chi-builder', ...land.slice(0, 2)]),
      role('barracks', land),
      role('aerie', [flier.id]),
      role('granary', []),
      role('riftStone', []),
      { ...role('riftAnchor', []), upgradeOf: 'chi-riftStone' },
      role('bridge', ships),
    ];
  } else {
    // No buildings: the Sovereign calls up Elders (and a few fighters), Elders the rest.
    helper = { ...part(THORNWILD.units, (u) => u.id === 'thorn-elder', 'chi-elder'), name: 'Elder' };
    helper.trains = [...g];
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
    // Without buildings there are no bridges: it always embarks from any shore.
    embarkAnywhere: !buildingsChassis || r() < 0.5,
    delverMove2: r() < 0.25,
    hellsworn: r() < 0.25,
    offering: r() < 0.25,
    cleansing: r() < 0.25,
    wanderingGate: r() < 0.25,
  };
  if (traits.claimsRifts) sov.keywords = [...(sov.keywords ?? []), 'rite'];
  // An even start, like the real factions: random fighters up to the budget, the rest as mana.
  // Valuable faction traits are paid for out of the start (cost-formula.json `traits`).
  const traitCost = Object.entries({ ...traits, buildings: buildingsChassis }).reduce(
    (t, [k, on]) => t + (on ? (f.traits?.[k] ?? 0) : 0),
    0,
  );
  const budget = START_VALUE - HALL_VALUE - helper.cost - traitCost;
  const battle: string[] = [];
  let spent = 0;
  // (Ships aren't in it: a start is on land.)
  const starters = fighters.filter((u) => u.domain !== 'naval');
  for (let misses = 0; misses < 6;) {
    const u = pick(r, starters);
    if (spent + u.cost <= budget - 1) {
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
    embark: traits.embarkAnywhere ? 'anywhere' : 'bridge',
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
    // The newer formula terms, averaged over its fighters (the formula's own feature values).
    ...Object.fromEntries(
      NEW_TERMS.map((name) => {
        const j = (FORMULA_FEATURES as readonly string[]).indexOf(name);
        const mean = fighters.reduce((t, u) => t + featuresOf(u)[j]!, 0) / fighters.length;
        return [name, mean];
      }),
    ),
    // How far its prices were nudged from the formula (ln): what a price change is worth.
    priceLevel:
      fighters.reduce(
        (t, u) => t + Math.log(u.cost / (formulaCost(f, featureStats(u)) * (f.chimeraScale ?? 1))),
        0,
      ) / fighters.length,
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
