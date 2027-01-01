/**
 * Mana-cost calibration from combat sims.
 *
 * 1. Skirmishes: an equal-mana squad of one unit against a squad of another, on open ground, in a
 *    forest, and round a lake (where ships can fight). Both sides use the same simple fighter AI.
 * 2. A calibration curve: the same unit against itself with more mana on one side, so a result
 *    can be read as "fought like having x% more mana".
 * 3. Strength per mana for every unit (least squares over all pairings), so its sim-fair price is
 *    its cost times its strength. Then a formula fitted to unit stats (see fitFormula).
 */
import {
  addOwUnit,
  applyOwCommand,
  approachSpot,
  attackableTargets,
  CELL,
  cellIndex,
  convertTargets,
  costField,
  type CostField,
  DAMAGE_TABLE,
  dist,
  exactClearance,
  gaitOf,
  healTargets,
  newSkirmish,
  type OwCommand,
  type OwMap,
  type OwState,
  type OwUnit,
  planMove,
  type UnitDef,
  previewAttack,
  UNIT_DEFS,
  unitCostField,
  unitDef,
  type Vec,
} from '@mana/engine';

export type Arena = 'open' | 'forest' | 'lake';

const W = 1400;
const H = 900;
const rect = (x0: number, y0: number, x1: number, y1: number): Vec[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

export const ARENAS: Record<Arena, OwMap> = {
  open: { id: 'arena-open', name: 'Open', width: W, height: H, terrain: [], starts: [], rifts: [] },
  forest: {
    id: 'arena-forest',
    name: 'Forest',
    width: W,
    height: H,
    terrain: [{ kind: 'forest', points: rect(0, 0, W, H) }],
    starts: [],
    rifts: [],
  },
  // A lake across the middle, with land round its top and bottom ends.
  lake: {
    id: 'arena-lake',
    name: 'Lake',
    width: W,
    height: H,
    terrain: [{ kind: 'water', points: rect(450, 180, 950, 720) }],
    starts: [],
    rifts: [],
  },
};

const naval = (id: string) => UNIT_DEFS[id]!.domain === 'naval';

/** Can this unit fight in this arena (ships need the lake)? */
export const fitsArena = (id: string, a: Arena) => !naval(id) || a === 'lake';

/** Squad sizes for two units at about `budget` mana each, as even in mana as whole units allow. */
export function squads(a: string, b: string, budget: number): [number, number] {
  const ca = UNIT_DEFS[a]!.cost;
  const cb = UNIT_DEFS[b]!.cost;
  let best: [number, number] = [1, 1];
  let err = Infinity;
  for (let t = budget * 0.8; t <= budget * 1.25; t += 1) {
    const na = Math.max(1, Math.round(t / ca));
    const nb = Math.max(1, Math.round(t / cb));
    const e = Math.abs(Math.log((na * ca) / (nb * cb)));
    if (e < err - 1e-9) {
      err = e;
      best = [na, nb];
    }
  }
  return best;
}

/** Spots for a squad: a block facing the enemy, on its side of the arena, in its element. */
function formation(map: OwMap, id: string, n: number, side: 0 | 1): Vec[] {
  const d = UNIT_DEFS[id]!;
  const gap = d.radius * 2 + 8;
  const out: Vec[] = [];
  const wantWater = naval(id);
  const domain = d.domain ?? 'ground';
  const ok = (p: Vec) =>
    wantWater
      ? exactClearance(map, p, 'naval') >= d.radius + 2
      : exactClearance(map, p, domain === 'amphibious' ? 'amphibious' : 'ground') >= d.radius + 2;
  // Ships start in the lake on their side; everyone else on the land at their end.
  const x0 = wantWater ? (side === 0 ? 480 : 920) : side === 0 ? 120 : W - 120;
  const dir = side === 0 ? 1 : -1;
  for (let col = 0; out.length < n && col < 12; col++)
    for (let row = 0; out.length < n && row < 30; row++) {
      const y = H / 2 + (row % 2 ? 1 : -1) * Math.ceil(row / 2) * gap;
      const p = { x: x0 + dir * col * gap, y };
      if (y > 20 && y < H - 20 && ok(p)) out.push(p);
    }
  return out;
}

export type SkirmishResult = {
  a: string;
  b: string;
  arena: Arena;
  /** Seat of `a` (0 moves first). */
  seat: 0 | 1;
  na: number;
  nb: number;
  /** Mana-weighted health left: +1 a wins untouched, -1 b wins untouched, 0 even. */
  score: number;
  turns: number;
};

const value = (s: OwState, owner: string) =>
  Object.values(s.units)
    .filter((u) => u.owner === owner)
    .reduce((t, u) => t + unitDef(u).cost * (u.hp / unitDef(u).hp), 0);

/** A plain fighter: convert, heal, hit the best target, else close in (ranged units keep at range). */
function fighterCommand(s: OwState, u: OwUnit, goals: Map<string, CostField>): OwCommand | null {
  const d = unitDef(u);
  const convert = convertTargets(s, u)[0];
  if (convert) return { type: 'convert', unitId: u.id, targetId: convert.id };
  if (healTargets(s, u).length >= 2) return { type: 'heal', unitId: u.id };
  type P = NonNullable<ReturnType<typeof previewAttack>>;
  const score = (p: P, hp: number) => (p.kills ? 50 : 0) + p.damage - p.retaliation * 1.5 - hp * 0.01;
  const hit = attackableTargets(s, u)
    .map((t) => ({ t, p: previewAttack(s, u, t.id)! }))
    .filter(({ p }) => !p.attackerDies || p.kills)
    .sort((x, y) => score(y.p, y.t.hp) - score(x.p, x.t.hp))[0];
  if (hit) return { type: 'attack', unitId: u.id, targetId: hit.t.id };
  if (u.movesLeft <= 0) return null;
  const foes = Object.values(s.units).filter((o) => o.owner !== u.owner);
  if (!u.hasAttacked) {
    const field = unitCostField(s, u);
    const strike = foes
      .filter((o) => dist(o.pos, u.pos) < u.movesLeft + d.range + 80)
      .map((o) => {
        const at = approachSpot(s, u, o.id, field);
        if (!at) return null;
        const mover = { ...u, pos: at, movedThisTurn: true };
        const p = previewAttack({ ...s, units: { ...s.units, [u.id]: mover } }, mover, o.id);
        return p && (!p.attackerDies || p.kills) ? { o, p } : null;
      })
      .filter((x): x is { o: OwUnit; p: P } => !!x)
      .sort((x, y) => score(y.p, y.o.hp) - score(x.p, x.o.hp))[0];
    if (strike && (strike.p.kills || strike.p.damage > strike.p.retaliation))
      return { type: 'moveAttack', unitId: u.id, targetId: strike.o.id };
  }
  // Close in on the nearest foe it can hurt, along the ground (round the lake).
  const foe = foes.sort((x, y) => dist(x.pos, u.pos) - dist(y.pos, u.pos))[0];
  if (!foe) return null;
  const goal = {
    x: (Math.floor(foe.pos.x / CELL) + 0.5) * CELL,
    y: (Math.floor(foe.pos.y / CELL) + 0.5) * CELL,
  };
  const key = `${goal.x},${goal.y}:${d.domain ?? 'ground'}:${d.radius}:${d.air ? 1 : 0}`;
  let gf = goals.get(key);
  if (!gf && !d.air) {
    gf = costField(s.map, {
      from: goal,
      radius: d.radius,
      air: false,
      domain: d.domain ?? 'ground',
      gait: gaitOf(d),
      budget: 1e7,
      blockers: [],
      occupants: [],
    });
    goals.set(key, gf);
  }
  const far = (p: Vec) => {
    if (!gf) return dist(p, goal);
    const c = gf.cost[cellIndex(s.map, p, gf.cols, gf.rows)] ?? Infinity;
    return Number.isFinite(c) ? c : dist(p, goal) + 1e5;
  };
  const keep = d.range > 100 ? d.range * 0.8 : 0;
  const sc = (p: Vec) => (keep > 0 ? Math.abs(far(p) - keep) : far(p));
  const field = unitCostField(s, u);
  const cands: { p: Vec; v: number }[] = [];
  for (let i = 0; i < field.cost.length; i++) {
    if (!(field.cost[i]! <= u.movesLeft - 2)) continue;
    const p = { x: ((i % field.cols) + 0.5) * CELL, y: (Math.floor(i / field.cols) + 0.5) * CELL };
    cands.push({ p, v: sc(p) });
  }
  cands.sort((x, y) => x.v - y.v || x.p.x - y.p.x || x.p.y - y.p.y);
  const here = sc(u.pos);
  for (const c of cands.slice(0, 8)) {
    if (c.v >= here - 5) break;
    if (planMove(s, u, c.p, field)) return { type: 'move', unitId: u.id, to: c.p };
  }
  return null;
}

/** One skirmish: `na` of unit a (seat `seat`) against `nb` of unit b, until one side is gone. */
export function skirmish(opts: {
  a: string;
  b: string;
  na: number;
  nb: number;
  arena: Arena;
  seat: 0 | 1;
  seed: string;
  maxTurns?: number;
}): SkirmishResult {
  const map = ARENAS[opts.arena];
  const s = newSkirmish({
    seed: opts.seed,
    map: {
      ...map,
      starts: [
        { x: 100, y: H / 2 },
        { x: W - 100, y: H / 2 },
      ],
    },
  });
  for (const id of Object.keys(s.units)) delete s.units[id];
  const [pa, pb] = opts.seat === 0 ? ['p1', 'p2'] : ['p2', 'p1'];
  formation(map, opts.a, opts.na, opts.seat).forEach((p) => addOwUnit(s, pa!, opts.a, p));
  formation(map, opts.b, opts.nb, opts.seat === 0 ? 1 : 0).forEach((p) => addOwUnit(s, pb!, opts.b, p));
  const startA = value(s, pa!);
  const startB = value(s, pb!);
  const maxTurns = opts.maxTurns ?? 40;
  const goals = new Map<string, CostField>();
  let st = s;
  let turns = 0;
  while (turns < maxTurns * 2) {
    const me = st.activePlayer;
    const done = new Set<string>();
    for (let guard = 0; guard < 400; guard++) {
      const u = Object.values(st.units).find((o) => o.owner === me && !done.has(o.id));
      if (!u) break;
      const cmd = fighterCommand(st, u, goals);
      const r = cmd ? applyOwCommand(st, cmd, { inPlace: true }) : null;
      if (!r || !r.ok) {
        done.add(u.id);
        continue;
      }
      st = r.state;
      if (cmd!.type !== 'move') done.add(u.id); // after a move it may still attack
    }
    const r = applyOwCommand(st, { type: 'endTurn' }, { inPlace: true });
    if (r.ok) st = r.state;
    turns++;
    if (value(st, 'p1') === 0 || value(st, 'p2') === 0) break;
  }
  const score = value(st, pa!) / startA - value(st, pb!) / startB;
  return { a: opts.a, b: opts.b, arena: opts.arena, seat: opts.seat, na: opts.na, nb: opts.nb, score, turns };
}

/** Faction units that fight (not Builders, Elders, Sovereigns or boats), plus any generated pool. */
export function combatUnits(): string[] {
  return Object.values(UNIT_DEFS)
    .filter((d) => /^(sky|cin|tide|thorn|chp)-/.test(d.id))
    .filter((d) => d.attack > 0 && !d.builder && !d.sovereign && !(d.trains ?? []).length)
    .map((d) => d.id);
}
/** Are these the hand-made units (not a generated pool)? */
export const isReal = (id: string) => !id.startsWith('chp-');

export type CostJob =
  | { kind: 'pair'; a: string; b: string; arena: Arena; budget: number; seat: 0 | 1 }
  | { kind: 'calib'; a: string; ratio: number; seat: 0 | 1 };

export const CALIB_UNITS = [
  'sky-spearman',
  'cin-thrall',
  'sky-longbow',
  'thorn-wolfkin',
  'tide-reefguard',
  'cin-brute',
];
export const CALIB_RATIOS = [1, 1.15, 1.3, 1.5, 1.75, 2];

/**
 * Every pairing of the real units (both budgets, both seats, every arena they fit), each generated
 * unit against every real one (one budget), and the calibration set.
 */
export function costJobs(): CostJob[] {
  const jobs: CostJob[] = [];
  const all = combatUnits();
  const us = all.filter(isReal);
  for (const g of all.filter((u) => !isReal(u)))
    for (const b of us)
      for (const arena of ['open', 'forest', 'lake'] as Arena[]) {
        if (!fitsArena(g, arena) || !fitsArena(b, arena)) continue;
        for (const seat of [0, 1] as const) jobs.push({ kind: 'pair', a: g, b, arena, budget: 30, seat });
      }
  for (let i = 0; i < us.length; i++)
    for (let j = i + 1; j < us.length; j++)
      for (const arena of ['open', 'forest', 'lake'] as Arena[]) {
        if (!fitsArena(us[i]!, arena) || !fitsArena(us[j]!, arena)) continue;
        for (const budget of [24, 40])
          for (const seat of [0, 1] as const)
            jobs.push({ kind: 'pair', a: us[i]!, b: us[j]!, arena, budget, seat });
      }
  for (const a of CALIB_UNITS)
    for (const ratio of CALIB_RATIOS)
      for (const seat of [0, 1] as const) jobs.push({ kind: 'calib', a, ratio, seat });
  return jobs;
}

export function runCostJob(j: CostJob): SkirmishResult & { job: CostJob } {
  if (j.kind === 'pair') {
    const [na, nb] = squads(j.a, j.b, j.budget);
    return { job: j, ...skirmish({ a: j.a, b: j.b, na, nb, arena: j.arena, seat: j.seat, seed: 'costs' }) };
  }
  const c = UNIT_DEFS[j.a]!.cost;
  const nb = Math.max(2, Math.round(30 / c));
  const na = Math.max(1, Math.round(nb * j.ratio));
  return { job: j, ...skirmish({ a: j.a, b: j.a, na, nb, arena: 'open', seat: j.seat, seed: 'costs' }) };
}

type Done = SkirmishResult & { job: CostJob };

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
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** Ridge least squares: argmin |Xβ - y|² + λ|β|² (the intercept, column 0, unpenalised). */
function ridge(X: number[][], y: number[], lambda: number): number[] {
  const p = X[0]!.length;
  const A = Array.from({ length: p }, (_, i) =>
    Array.from(
      { length: p },
      (_, j) => X.reduce((t, row) => t + row[i]! * row[j]!, 0) + (i === j && i > 0 ? lambda : 0),
    ),
  );
  const b = Array.from({ length: p }, (_, i) => X.reduce((t, row, k) => t + row[i]! * y[k]!, 0));
  return solve(A, b);
}

/** Keywords a fighter can have that the formula prices (the rest are faction machinery). */
export const COMBAT_KEYWORDS = [
  'dash',
  'escape',
  'fortify',
  'stiff',
  'swarm',
  'splash',
  'persist',
  'ambush',
  'camouflage',
  'burn',
  'flammable',
  'heal',
  'convert',
] as const;
export const FORMULA_FEATURES = [
  '1',
  'ln HP',
  'ln attack',
  'ln move',
  'ln(1 + range/100)',
  'air',
  'heavy',
  // Ranged (range over 100): a premium on top of the range curve, which the skirmishes underrate.
  'ranged',
  ...COMBAT_KEYWORDS,
  // Attack types other than melee and ranged.
  'magic',
  'siege',
  'antiair',
  // Water only (ships, sea beasts), and land-and-water (swimmers). A swimmer that crawls ashore
  // (land speed s) counts 1 − s water only and s land-and-water.
  'naval',
  'amphibious',
  // Its own multipliers: against fliers (flak) and anything on the water, over what its attack
  // type would do, and ln of its multiplier against buildings.
  'vsAir',
  'vsNaval',
  'ln vsBuildings',
  // Lays a walkable lava crust over the water it crosses (Salamander).
  'crust',
] as const;
type Stats = Pick<UnitDef, 'hp' | 'attack' | 'move' | 'range' | 'air' | 'armor' | 'keywords'> &
  Partial<
    Pick<UnitDef, 'attackType' | 'domain' | 'vsAir' | 'vsNaval' | 'vsBuildings' | 'landSpeed' | 'crust'>
  >;
export function features(d: Stats): number[] {
  const type = d.attackType ?? 'melee';
  return [
    1,
    Math.log(d.hp),
    Math.log(Math.max(1, d.attack)),
    Math.log(Math.max(1, d.move)),
    Math.log(1 + d.range / 100),
    d.air ? 1 : 0,
    d.armor === 'heavy' ? 1 : 0,
    d.range > 100 ? 1 : 0,
    ...COMBAT_KEYWORDS.map((k) => (d.keywords.includes(k) ? 1 : 0)),
    type === 'magic' ? 1 : 0,
    type === 'siege' ? 1 : 0,
    type === 'antiair' ? 1 : 0,
    // A sea beast that crawls ashore (land speed under 1) is part ship, part swimmer.
    d.domain === 'naval' ? 1 : d.domain === 'amphibious' ? 1 - (d.landSpeed ?? 1) : 0,
    d.domain === 'amphibious' ? (d.landSpeed ?? 1) : 0,
    d.vsAir !== undefined ? d.vsAir - DAMAGE_TABLE[type].air : 0,
    d.vsNaval !== undefined ? d.vsNaval - 1 : 0,
    Math.log(d.vsBuildings ?? 1),
    d.crust ? 1 : 0,
  ];
}

/** The fitted formula, as stored in cost-formula.json. */
export type CostFormula = {
  fitted: string;
  units: number;
  skirmishes: number;
  features: string[];
  beta: number[];
  /** How it was made, beyond the skirmish fit (e.g. a match calibration). */
  note?: string | undefined;
  /**
   * Generated (Chimera) fighters cost this many times the formula. Random stat and keyword mixes
   * are worth less than designed ones, so this is calibrated in matches until Chimeras break even.
   */
  chimeraScale?: number | undefined;
  /**
   * Faction traits' worth in mana, from the Chimera fits (e.g. strideBeach): a Chimera that draws
   * one starts with that much less, the way a real faction's start would pay for it.
   */
  traits?: Record<string, number> | undefined;
};

/** A unit's formula price (unrounded). Features the formula doesn't know count as 0. */
export function formulaCost(f: CostFormula, d: Stats): number {
  const x = features(d);
  const names = FORMULA_FEATURES as readonly string[];
  return Math.exp(f.features.reduce((t, name, j) => t + (x[names.indexOf(name)] ?? 0) * f.beta[j]!, 0));
}

export type CostFit = {
  /** Calibration: score ≈ tanh(k · ln(mana ratio)). */
  k: number;
  /** Per unit: current cost, sim-fair cost, formula cost, strength per mana by arena. */
  units: { id: string; cost: number; fair: number; formula: number; r: Partial<Record<Arena, number>> }[];
  /** ln(cost) = Σ β·feature. */
  beta: number[];
  /** Mean ln(current / formula) per faction: a faction-wide price level. */
  factionLevel: Record<string, number>;
  skirmishes: number;
};

export const toFormula = (fit: CostFit): CostFormula => ({
  fitted: new Date().toISOString().slice(0, 10),
  units: fit.units.length,
  skirmishes: fit.skirmishes,
  features: [...FORMULA_FEATURES],
  beta: fit.beta.map((b) => +b.toFixed(4)),
});

export function fitCosts(results: Done[], opts: { exclude?: string[] } = {}): CostFit {
  // 1. Calibration: the same unit against itself with more mana on one side.
  const cal = results.filter((r) => r.job.kind === 'calib');
  let k = 1;
  let best = Infinity;
  for (let t = 0.2; t <= 8; t += 0.02) {
    const e = cal.reduce((s, r) => s + (Math.tanh(t * Math.log(r.na / r.nb)) - r.score) ** 2, 0);
    if (e < best) {
      best = e;
      k = t;
    }
  }
  // 2. Strength per mana: each pairing says r_a - r_b (in ln mana), after the squads' mana gap.
  const pairs = results.filter((r) => r.job.kind === 'pair');
  const units = combatUnits().filter((u) => !(opts.exclude ?? []).includes(u));
  const idx = new Map(units.map((u, i) => [u, i]));
  const rByArena: Partial<Record<Arena, number[]>> = {};
  for (const arena of ['open', 'forest', 'lake'] as Arena[]) {
    const rows: number[][] = [];
    const ys: number[] = [];
    for (const r of pairs.filter((p) => p.arena === arena)) {
      const ia = idx.get(r.a);
      const ib = idx.get(r.b);
      if (ia === undefined || ib === undefined) continue;
      const y = Math.max(-0.97, Math.min(0.97, r.score));
      const gap = Math.log((r.na * UNIT_DEFS[r.a]!.cost) / (r.nb * UNIT_DEFS[r.b]!.cost));
      const row = new Array<number>(units.length).fill(0);
      row[ia] = 1;
      row[ib] = -1;
      rows.push(row);
      ys.push(Math.atanh(y) / k - gap);
    }
    if (!rows.length) continue;
    // Pin the mean to 0 with a heavy extra row.
    rows.push(new Array<number>(units.length).fill(10));
    ys.push(0);
    const AtA = units.map((_, i) =>
      units.map((_, j) => rows.reduce((t, row) => t + row[i]! * row[j]!, 0) + (i === j ? 1e-6 : 0)),
    );
    const Atb = units.map((_, i) => rows.reduce((t, row, n) => t + row[i]! * ys[n]!, 0));
    rByArena[arena] = solve(AtA, Atb);
  }
  const W: Record<Arena, number> = { open: 0.4, forest: 0.3, lake: 0.3 };
  const r = units.map((u, i) => {
    let t = 0;
    let w = 0;
    for (const a of ['open', 'forest', 'lake'] as Arena[])
      if (fitsArena(u, a) && rByArena[a]) {
        t += W[a] * rByArena[a]![i]!;
        w += W[a];
      }
    return t / w;
  });
  // 3. Fair cost: cost × strength, scaled so the real roster's total stays the same.
  const raw = units.map((u, i) => UNIT_DEFS[u]!.cost * Math.exp(r[i]!));
  const real = units.map((u, i) => [u, i] as const).filter(([u]) => isReal(u));
  const scale =
    real.reduce((t, [u]) => t + UNIT_DEFS[u]!.cost, 0) / real.reduce((t, [, i]) => t + raw[i]!, 0);
  const fair = raw.map((v) => v * scale);
  // 4. The formula: ln(fair) from the stats.
  const X = units.map((u) => features(UNIT_DEFS[u]!));
  const beta = ridge(X, fair.map(Math.log), 0.3);
  const formula = X.map((x) => Math.exp(x.reduce((t, v, j) => t + v * beta[j]!, 0)));
  const factionLevel: Record<string, number> = {};
  for (const pre of ['sky', 'cin', 'tide', 'thorn']) {
    const mine = units.map((u, i) => [u, i] as const).filter(([u]) => u.startsWith(`${pre}-`));
    factionLevel[pre] =
      mine.reduce((t, [u, i]) => t + Math.log(UNIT_DEFS[u]!.cost / formula[i]!), 0) / mine.length;
  }
  return {
    k,
    beta,
    factionLevel,
    skirmishes: results.length,
    units: units.map((id, i) => ({
      id,
      cost: UNIT_DEFS[id]!.cost,
      fair: fair[i]!,
      formula: formula[i]!,
      r: Object.fromEntries(
        (['open', 'forest', 'lake'] as Arena[])
          .filter((a) => fitsArena(id, a) && rByArena[a])
          .map((a) => [a, rByArena[a]![i]!]),
      ),
    })),
  };
}
