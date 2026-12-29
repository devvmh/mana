import {
  activePlayer,
  canPact,
  attackableTargets,
  buildingDef,
  buildableBy,
  buildCost,
  canTrain,
  CELL,
  firesAt,
  dist,
  BUILDING_DEFS,
  approachSpot,
  cellIndex,
  roundVec,
  calledCost,
  camouflaged,
  unloadSpots,
  afloatDef,
  embarkSpots,
  landSpots,
  EMBARK_COST,
  BRIDGE_HALF_WIDTH,
  planBridge,
  aboard,
  capacityOf,
  deckStriker,
  canBoard,
  applyOwCommand,
  canScorch,
  seenBy,
  siteNeeds,
  gaitOf,
  canForage,
  exactClearance,
  canTrainFrom,
  heldRifts,
  inForest,
  planRite,
  RIFT_HOLD_RADIUS,
  RIFT_SNAP,
  RITE_COST,
  convertTargets,
  healTargets,
  DAMAGE_TABLE,
  damageMult,
  factionOf,
  friendsInFire,
  UNIT_DEFS,
  type MatchCommand,
  type MatchState,
  type OwCommand,
  type OwState,
  type OwUnit,
  planBuild,
  planMove,
  previewAttack,
  type RngState,
  unitCostField,
  unitDef,
  type Vec,
  costField,
  type CostField,
  BUILD_REACH,
  type UnitDef,
  trainPrice,
} from '@mana/engine';
import { greedyBot, type HellBot } from './index.ts';

type OwAction = Exclude<OwCommand, { type: 'endTurn' }>;

/** Plays one seat of a full match. Make one per player per game (bots keep memory). */
export interface MatchBot {
  readonly name: string;
  nextCommand(state: MatchState, rng: RngState): MatchCommand;
}

export type MatchBotOptions = {
  /** Combat units to gather before marching on the enemy. */
  attackAt?: number;
  /** Focus fire, strike on the move and pull back badly hurt units (Normal). Off for Easy. */
  tactics?: boolean;
  /** Granaries to build before teching further. */
  granaries?: number;
  /** Whether to anchor a rift for a second Hellgate. */
  anchor?: boolean;
  /** How much each unit of a kind already owned discounts buying another (0: always the best). */
  diversity?: number;
  /** Save up for the best unit on offer instead of spending on cheap ones every turn. */
  saveUp?: boolean;
  /** A faction's taste: multiplies how much the bot wants each unit (def id → factor). */
  prefer?: Record<string, number> | undefined;
  /** Building roles in the order to raise them (default barracks, rift stone, granary, anchor, aerie, harbor). */
  order?: readonly string[] | undefined;
  /**
   * Where the army waits while it gathers: in front of the Sovereign ('muster', the default), dug in
   * round her and standing still so it fortifies ('hold'), on the water nearest the middle
   * ('water'), or in the woods nearest the middle ('forest').
   */
  stance?: 'muster' | 'hold' | 'water' | 'forest' | undefined;
  /** How far from its Sovereign the gathering army will strike on the move (default 450). */
  reach?: number | undefined;
  /** How much stronger (by unit cost) the army must be to march before it has `attackAt` (default 1.5). */
  aheadBy?: number | undefined;
  /** From this round on, march with whatever army there is (default 25). */
  lateRound?: number | undefined;
};

// The one Rift Stone sits in the contested middle: raise an army before walking a builder there.
/** How much further from its goal a forest-loving unit will stop to stand in the woods. */
const FOREST_PULL = 40;

/** How much each unit of a kind already owned discounts buying another (a mixed army). */
const DIVERSITY = 0.15;
/** From this round on, march with whatever army there is: no more waiting to mass up (no stalemates). */
const LATE_ROUND = 25;

const OW_ORDER = ['barracks', 'riftStone', 'granary', 'riftAnchor', 'aerie', 'harbor', 'bridge'] as const;

/**
 * Greedy heuristics, one command at a time:
 *  - Overworld: build (rift stone → barracks → granary → anchor → aerie), train the best unit each
 *    building can afford, gather an army, then push for the enemy Sovereign. Attack whatever gives
 *    the best trade in range.
 *  - Hell: the greedy Hell bot.
 */
export function greedyMatchBot(opts: MatchBotOptions = {}): MatchBot {
  const attackAt = opts.attackAt ?? 6;
  const tactics = opts.tactics ?? true;
  const wantGranaries = opts.granaries ?? 1;
  const wantAnchor = opts.anchor ?? true;
  const diversity = opts.diversity ?? DIVERSITY;
  const saveUp = opts.saveUp ?? true;
  const prefer = opts.prefer ?? {};
  const order = opts.order ?? OW_ORDER;
  const stance = opts.stance ?? 'muster';
  const reach = opts.reach ?? 450;
  const aheadBy = opts.aheadBy ?? 1.5;
  const lateRound = opts.lateRound ?? LATE_ROUND;
  const hell: HellBot = greedyBot();
  let doneKey = '';
  let done = new Set<string>();

  /** Roles of the buildings a player owns, so the plan works for every faction. */
  const ownedDefs = (s: OwState, me: string) =>
    Object.values(s.buildings)
      .filter((b) => b.owner === me)
      .map((b) => buildingDef(b).role as string);

  /** This faction's building for a role. */
  const forRole = (s: OwState, me: string, role: string): string | null =>
    Object.values(factionOf(s.factions?.[me]).buildings).find((b) => b.role === role)?.id ?? null;

  // ── Reach: can a kind of unit get at the enemy from here at all, on this map? ──
  // Everything below asks this instead of assuming armies can walk over. On a map of islands, a
  // ground army stays home and the bot buys fliers, ships, swimmers and ferries instead.

  /** The nav-cell centre nearest `p` where a unit of this def can stand, or null. */
  const standCache = new Map<string, Vec | null>();
  function standNear(s: OwState, d: UnitDef, p: Vec): Vec | null {
    if (d.air) return p;
    const domain = d.domain ?? 'ground';
    const gait = gaitOf(d);
    const key = `${s.map.id}:${(s.map.bridges ?? []).length}:${domain}:${d.radius}:${gait.bulky}:${Math.round(p.x / CELL)},${Math.round(p.y / CELL)}`;
    if (standCache.has(key)) return standCache.get(key)!;
    // Start from the point's own cell: usually clear, and then only nearer cells are tested.
    const own = { x: (Math.floor(p.x / CELL) + 0.5) * CELL, y: (Math.floor(p.y / CELL) + 0.5) * CELL };
    const ownClear = exactClearance(s.map, own, domain, gait) >= d.radius;
    let best: Vec | null = ownClear ? own : null;
    let bestD = ownClear ? dist(own, p) : Infinity;
    for (let y = CELL / 2; y < s.map.height; y += CELL)
      for (let x = CELL / 2; x < s.map.width; x += CELL) {
        const c = { x, y };
        const dd = dist(c, p);
        if (dd >= bestD || dd > 900) continue;
        if (exactClearance(s.map, c, domain, gait) >= d.radius) {
          best = c;
          bestD = dd;
        }
      }
    if (standCache.size > 2000) standCache.clear();
    standCache.set(key, best);
    return best;
  }

  /** Static-terrain movement cost from a standing spot, for a unit's mobility (cached). */
  const reachFields = new Map<string, CostField>();
  function fieldFrom(s: OwState, d: UnitDef, from: Vec): CostField {
    const domain = d.domain ?? 'ground';
    const gait = gaitOf(d);
    const key = `${s.map.id}:${(s.map.bridges ?? []).length}:${domain}:${d.radius}:${gait.stride.join('+')}:${gait.bulky}:${from.x},${from.y}`;
    let f = reachFields.get(key);
    if (!f) {
      if (reachFields.size > 200) reachFields.clear();
      f = costField(s.map, {
        from,
        radius: d.radius,
        air: false,
        domain,
        gait,
        budget: 1e7,
        blockers: [],
        occupants: [],
      });
      reachFields.set(key, f);
    }
    return f;
  }

  /** Can a unit of this def get from `from` to within `within` of `target`? Fliers always can. */
  const reachCache = new Map<string, { f: CostField; ok: boolean }[]>();
  function canReach(s: OwState, d: UnitDef, from: Vec, target: Vec, within: number): boolean {
    if (d.air) return true;
    const start = standNear(s, d, from);
    if (!start) return false;
    const key = `${s.map.id}:${(s.map.bridges ?? []).length}:${d.id}:${d.domain ?? 'ground'}:${Math.round(target.x / CELL)},${Math.round(target.y / CELL)}:${within}`;
    // One search answers for every cell it reaches (same unit kind, so the same ground), so a
    // unit that moved within its region needs no new search.
    const regions = reachCache.get(key) ?? [];
    for (const r of regions) {
      if (Number.isFinite(r.f.cost[cellIndex(s.map, start, r.f.cols, r.f.rows)] ?? Infinity)) return r.ok;
    }
    const f = fieldFrom(s, d, start);
    let ok = false;
    for (let i = 0; i < f.cost.length && !ok; i++) {
      if (!Number.isFinite(f.cost[i]!)) continue;
      const c = { x: ((i % f.cols) + 0.5) * CELL, y: (Math.floor(i / f.cols) + 0.5) * CELL };
      if (dist(c, target) <= within) ok = true;
    }
    if (reachCache.size > 500) reachCache.clear();
    reachCache.set(key, [...regions, { f, ok }]);
    return ok;
  }

  /** Our home (Hall, else Sovereign) and the enemy's (Sovereign, else Hall, else their start). */
  function homes(s: OwState, me: string): { mine: Vec; theirs: Vec } {
    const sov = (mine: boolean) =>
      Object.values(s.units).find((o) => (o.owner === me) === mine && !o.demon && unitDef(o).sovereign)?.pos;
    const hall = (mine: boolean) =>
      Object.values(s.buildings).find((b) => (b.owner === me) === mine && buildingDef(b).role === 'hall')
        ?.pos;
    const i = Math.max(0, s.playerOrder.indexOf(me));
    const start = s.map.starts[i] ?? { x: 0, y: 0 };
    const mirror = { x: s.map.width - start.x, y: s.map.height - start.y };
    return { mine: hall(true) ?? sov(true) ?? start, theirs: sov(false) ?? hall(false) ?? mirror };
  }

  /** Can a unit of this kind, trained at home, strike the enemy's home (on foot, or by boat)? */
  const strikeRange = (d: UnitDef) => d.range + d.radius + 30;
  function defReaches(s: OwState, me: string, id: string): boolean {
    const d = UNIT_DEFS[id];
    if (!d) return false;
    const h = homes(s, me);
    return canReach(s, d, h.mine, h.theirs, strikeRange(d)) || sailReaches(s, me, d, h.theirs);
  }
  /** Can this unit, from where it is, strike the enemy's home (on foot, or by boat)? */
  function unitReaches(s: OwState, me: string, u: OwUnit): boolean {
    const theirs = homes(s, me).theirs;
    if (canReach(s, unitDef(u), u.pos, theirs, strikeRange(unitDef(u)))) return true;
    return u.embarked
      ? canReach(s, unitDef(u), u.pos, theirs, SAIL_WITHIN)
      : sailReaches(s, me, unitDef(u), theirs);
  }

  // ── Embarking: any land unit takes to the water, from our bridges (or any shore, Thornwild) ──

  /**
   * Ties between spots near `from`, broken the same way for both seats on a mirrored map: forward
   * (toward the map centre) first, then one fixed side. (Scan order or x/y order isn't mirrored.)
   */
  function mirrorTie(s: OwState, from: Vec): (a: Vec, b: Vec) => number {
    const cx = s.map.width / 2 - from.x;
    const cy = s.map.height / 2 - from.y;
    const fwd = (p: Vec) => (p.x - from.x) * cx + (p.y - from.y) * cy;
    const side = (p: Vec) => (p.x - from.x) * cy - (p.y - from.y) * cx;
    return (a, b) => fwd(b) - fwd(a) || side(a) - side(b);
  }

  /** A boat gets close enough to a goal ashore when it can land within this of it. */
  const SAIL_WITHIN = 500;
  /** Water to set out from: beside each of our finished bridges (both sides), or by home. */
  function launchWaters(s: OwState, me: string, d: UnitDef): Vec[] {
    return launches(s, me, d).map((l) => l.water);
  }
  /** Where to set out from: the water, and (for bridge factions) the deck to stand on first. */
  function launches(s: OwState, me: string, d: UnitDef): { water: Vec; deck?: Vec }[] {
    const boat = afloatDef(d);
    if (factionOf(s.factions?.[me]).embark === 'anywhere') {
      const p = standNear(s, boat, homes(s, me).mine);
      return p ? [{ water: p }] : [];
    }
    const out: { water: Vec; deck?: Vec }[] = [];
    for (const b of Object.values(s.buildings)) {
      if (b.owner !== me || b.remaining > 0 || !b.span) continue;
      const { a, b: e } = b.span;
      const len = Math.max(1, dist(a, e));
      const n = { x: -(e.y - a.y) / len, y: (e.x - a.x) / len };
      const mid = { x: (a.x + e.x) / 2, y: (a.y + e.y) / 2 };
      const off = BRIDGE_HALF_WIDTH + boat.radius + 6;
      for (const k of [1, -1]) {
        const p = { x: mid.x + n.x * off * k, y: mid.y + n.y * off * k };
        if (exactClearance(s.map, p, 'naval') >= boat.radius) out.push({ water: p, deck: mid });
      }
    }
    return out;
  }
  /** Can a land unit of this kind get within landing distance of `goal` by boat from where we launch? */
  function sailReaches(s: OwState, me: string, d: UnitDef, goal: Vec): boolean {
    if (d.air || (d.domain ?? 'ground') !== 'ground' || d.sovereign) return false;
    return launchWaters(s, me, d).some((p) => canReach(s, afloatDef(d), p, goal, SAIL_WITHIN));
  }

  /**
   * Take to the water when walking there is the long way round (or no way at all): embark right
   * here if we can, else walk to one of our bridges (or, Thornwild, the nearest shore) first.
   */
  function embarkFor(s: OwState, me: string, u: OwUnit, goal: Vec): OwAction | null {
    const d = unitDef(u);
    if (u.embarked || d.air || (d.domain ?? 'ground') !== 'ground' || d.sovereign || u.movesLeft <= 0)
      return null;
    if ((s.mana[me] ?? 0) < EMBARK_COST) return null;
    const straight = dist(u.pos, goal);
    const walk = goalDistance(s, u, goal)(u.pos);
    if (!(walk > straight * 1.6 && walk - straight > 250)) return null;
    const boat = afloatDef(d);
    const sails = (p: Vec) => canReach(s, boat, p, goal, SAIL_WITHIN);
    const tie = mirrorTie(s, u.pos);
    const spot = embarkSpots(s, u.id)
      .filter(sails)
      .sort((a, b) => Math.round(dist(a, goal) - dist(b, goal)) || tie(a, b))[0];
    if (spot) return { type: 'embark', unitId: u.id, to: spot };
    // Walk to where we can set out: onto the nearest of our bridges, or to the nearest shore.
    const outs = launches(s, me, d).filter((l) => sails(l.water));
    if (factionOf(s.factions?.[me]).embark === 'anywhere') {
      const water = standNear(s, boat, u.pos);
      if (water && sails(water)) outs.unshift({ water });
    }
    const near = outs.sort((a, b) => dist(a.water, u.pos) - dist(b.water, u.pos))[0];
    const to = near && (near.deck ?? standNear(s, d, near.water));
    return to ? stepToward(s, u, to, 0) : null;
  }

  /**
   * An embarked unit comes ashore: near the goal (a short march on), or, when the boat can get no
   * closer (`stuck`), anywhere that's nearer the goal on foot than where it is.
   */
  function landFor(s: OwState, u: OwUnit, goal: Vec, stuck: boolean): OwAction | null {
    if (!u.embarked) return null;
    const far = goalDistance(s, { ...u, embarked: false }, goal);
    const tie = mirrorTie(s, u.pos);
    const best = landSpots(s, u.id)
      .map((p) => ({ p, d: far(p) }))
      .filter((x) => x.d < 1e5)
      .sort((a, b) => Math.round(a.d - b.d) || tie(a.p, b.p))[0];
    if (!best) return null;
    if (best.d < 450 || stuck) return { type: 'land', unitId: u.id, to: best.p };
    return null;
  }

  /** Cut off: none of the ground (or sea) fighters our Hall and barracks train can get at the enemy. */
  function cutOff(s: OwState, me: string): boolean {
    const f = factionOf(s.factions?.[me]);
    const core = [
      ...Object.values(f.buildings)
        .filter((b) => b.role === 'hall' || b.role === 'barracks')
        .flatMap((b) => b.trains),
      ...Object.values(f.units)
        .filter((u) => u.sovereign)
        .flatMap((u) => u.trains ?? []),
    ].filter(
      (id) =>
        (UNIT_DEFS[id]?.attack ?? 0) > 0 &&
        !UNIT_DEFS[id]?.builder &&
        !UNIT_DEFS[id]?.air &&
        !UNIT_DEFS[id]?.keywords.includes('carry'),
    );
    return core.length > 0 && core.every((id) => !defReaches(s, me, id));
  }

  /** Rift sites still free that our builders can get to: on foot, or by boat if we have one. */
  function freeRiftsFor(s: OwState, me: string): Vec[] {
    const boat =
      Object.values(s.units).some((c) => c.owner === me && capacityOf(unitDef(c)) > 0) ||
      factionOf(s.factions?.[me]).embark === 'anywhere' ||
      Object.values(s.buildings).some((b) => b.owner === me && b.remaining === 0 && !!b.span);
    return riftsFor(s, me).filter((r) => boat || walkableRift(s, me, r));
  }
  /** Free rift sites (no building on them yet). */
  function riftsFor(s: OwState, _me: string): Vec[] {
    const taken = Object.values(s.buildings).map((b) => b.pos);
    return s.map.rifts.filter((r) => taken.every((t) => dist(t, r) > 1));
  }
  /** Can our builders walk (or wade) from home to this rift? */
  function walkableRift(s: OwState, me: string, r: Vec): boolean {
    const builder = Object.values(factionOf(s.factions?.[me]).units).find((u) => u.builder);
    return (
      !builder ||
      canReach(
        s,
        UNIT_DEFS[builder.id] ?? (builder as UnitDef),
        homes(s, me).mine,
        r,
        BUILD_REACH + builder.radius,
      )
    );
  }
  /** A free rift our builders can only get to by boat (a rock in the sea). */
  const seaRift = (s: OwState, me: string): Vec | undefined =>
    riftsFor(s, me).find((r) => !walkableRift(s, me, r));

  /** Can this building go up anywhere on this map near home? (No harbours in a desert.) */
  const placeCache = new Map<string, boolean>();
  /** Water near home where a bridge (or pier) would fit, nearest home first. Cached per map and home. */
  const bridgeCache = new Map<string, Vec[]>();
  const BRIDGE_SITES = 8;
  function bridgeSites(s: OwState, me: string): Vec[] {
    const home = homes(s, me).mine;
    const key = `${s.map.id}:${(s.map.bridges ?? []).length}:${Math.round(home.x / 50)},${Math.round(home.y / 50)}`;
    const hit = bridgeCache.get(key);
    if (hit) return hit;
    const water: Vec[] = [];
    for (let y = 20; y < s.map.height; y += 40)
      for (let x = 20; x < s.map.width; x += 40) {
        const p = { x, y };
        if (dist(p, home) < 700 && exactClearance(s.map, p, 'naval') >= 20) water.push(p);
      }
    const tie = mirrorTie(s, home);
    water.sort((a, b) => Math.round(dist(a, home) - dist(b, home)) || tie(a, b));
    // Planning a bridge is slow: try the nearest water first, and stop at a few good sites.
    const sites: Vec[] = [];
    for (const p of water) {
      if (planBridge(s.map, p)) sites.push(p);
      if (sites.length >= BRIDGE_SITES) break;
    }
    bridgeCache.set(key, sites);
    return sites;
  }

  function placeable(s: OwState, me: string, id: string): boolean {
    const d = BUILDING_DEFS[id];
    if (!d) return false;
    if (d.upgradeOf) return true; // goes on a building we already have (an Anchor on our Rift Stone)
    if (d.onRift) return freeRiftsFor(s, me).length > 0;
    if (d.bridge) return bridgeSites(s, me).length > 0;
    if (!d.onWater && d.nearWater === undefined && d.nearForest === undefined) return true;
    const home = homes(s, me).mine;
    const key = `${s.map.id}:${id}:${Math.round(home.x / 100)},${Math.round(home.y / 100)}`;
    const hit = placeCache.get(key);
    if (hit !== undefined) return hit;
    let ok = false;
    const builder = Object.values(factionOf(s.factions?.[me]).units).find((u) => u.builder);
    if (d.onWater && builder?.domain !== 'amphibious') ok = false;
    else
      for (let y = 20; y < s.map.height && !ok; y += 40)
        for (let x = 20; x < s.map.width && !ok; x += 40) {
          const p = { x, y };
          if (dist(p, home) >= 900) continue;
          ok = d.onWater
            ? exactClearance(s.map, p, 'naval') >= d.radius + 2
            : exactClearance(s.map, p, 'ground') >= d.radius + 2 && !siteNeeds(s.map, d, p);
        }
    placeCache.set(key, ok);
    return ok;
  }

  /** Which building (def id) a builder should go for next, if any. */
  function nextBuild(s: OwState, me: string): string | null {
    const role = nextRole(s, me);
    return role ? forRole(s, me, role) : null;
  }

  const freeRift = (s: OwState, me: string) => freeRiftsFor(s, me).length > 0;

  function nextRole(s: OwState, me: string): string | null {
    const have = ownedDefs(s, me);
    const count = (id: string) => have.filter((d) => d === id).length;
    // Cut off from the enemy? Buildings whose units can get there (an aerie, a harbour) come first.
    // A bridge is somewhere to embark from (for factions that embark from bridges).
    const fromBridges = factionOf(s.factions?.[me]).embark === 'bridge';
    const reaches = (role: string) =>
      role === 'bridge'
        ? fromBridges
        : (BUILDING_DEFS[forRole(s, me, role) ?? '']?.trains ?? []).some((id) => defReaches(s, me, id));
    const isCutOff = cutOff(s, me);
    // Enemy fliers about, and our aerie trains fliers that outfight them (air superiority)? It
    // goes up right after the barracks.
    const enemyFliers = Object.values(s.units).filter((u) => u.owner !== me && unitDef(u).air).length;
    const aerieBeatsAir = (BUILDING_DEFS[forRole(s, me, 'aerie') ?? '']?.trains ?? []).some(
      (id) => (UNIT_DEFS[id]?.vsAir ?? 0) > 1,
    );
    const airFirst = enemyFliers >= 2 && aerieBeatsAir;
    const ordered = airFirst
      ? order.flatMap((r) => (r === 'aerie' ? [] : r === 'barracks' ? [r, 'aerie'] : [r]))
      : order;
    const plan = isCutOff
      ? [...ordered].sort(
          (a, b) => Number(reaches(b) && b !== 'barracks') - Number(reaches(a) && a !== 'barracks'),
        )
      : ordered;
    for (const id of plan) {
      const def = forRole(s, me, id);
      if (!def) continue; // this faction has no such building
      if (!placeable(s, me, def)) continue; // nowhere to put it on this map
      // Bridges are built only to embark from when the army can't walk there (the bots don't
      // bridge rivers), and fliers come first: boats full of infantry are easy to sink.
      if (id === 'bridge' && (!isCutOff || !fromBridges || (forRole(s, me, 'aerie') && count('aerie') === 0)))
        continue;
      // A dock that only launches ferries is wasted mana while the army can walk there.
      const trains = BUILDING_DEFS[def]?.trains ?? [];
      // Cut off, fliers first: a ferry full of infantry is easy to sink.
      const ferries = trains.length > 0 && trains.every((t) => UNIT_DEFS[t]?.keywords.includes('carry'));
      if (ferries && (!isCutOff || (forRole(s, me, 'aerie') && count('aerie') === 0))) continue;
      if (id === 'granary' && count('granary') >= wantGranaries) continue;
      if (id === 'riftAnchor' && (!wantAnchor || count('riftAnchor') > 0 || count('riftStone') === 0))
        continue;
      if (id === 'riftStone' && (count('riftStone') + count('riftAnchor') >= 1 || !freeRift(s, me))) continue;
      if ((id === 'barracks' || id === 'aerie' || id === 'harbor' || id === 'bridge') && count(id) > 0)
        continue;
      return id;
    }
    return null;
  }

  /** Best reachable point for a unit toward a goal: the nav cell within budget closest to it. */
  /**
   * Terrain-aware distance to a goal: Dijkstra outwards from the goal over static terrain for the
   * unit's movement domain, so armies walk round lagoons to the fords instead of hugging the shore.
   * Cached per goal point, domain and size. Air (and unreachable goals) use straight-line distance.
   */
  const goalFields = new Map<string, CostField>();
  function goalDistance(s: OwState, u: OwUnit, goal: Vec): (p: Vec) => number {
    const d = unitDef(u);
    const straight = (p: Vec) => dist(p, goal);
    if (d.air) return straight;
    const domain = d.domain ?? 'ground';
    const gait = gaitOf(d);
    const key = `${s.map.id}:${goal.x},${goal.y}:${domain}:${d.radius}:${gait.stride.join('+')}:${gait.bulky}`;
    let f = goalFields.get(key);
    if (!f) {
      if (goalFields.size > 400) goalFields.clear();
      f = costField(s.map, {
        from: goal,
        radius: d.radius,
        air: false,
        domain,
        gait,
        budget: 1e7,
        blockers: [],
        occupants: [],
      });
      goalFields.set(key, f);
    }
    const field = f;
    return (p: Vec) => {
      const c = field.cost[cellIndex(s.map, p, field.cols, field.rows)] ?? Infinity;
      return Number.isFinite(c) ? c : straight(p) + 1e5;
    };
  }

  /**
   * A goal on a nav-cell edge (like the map centre) belongs to the cell on the unit's side of it.
   * Otherwise both seats aim at the same cell, and a mirrored map stops playing as a mirror.
   */
  function snapGoal(goal: Vec, from: Vec): Vec {
    const axis = (g: number, f: number) =>
      g % CELL === 0 ? g + (f < g ? -CELL / 2 : CELL / 2) : (Math.floor(g / CELL) + 0.5) * CELL;
    return { x: axis(goal.x, from.x), y: axis(goal.y, from.y) };
  }

  function stepToward(s: OwState, u: OwUnit, target: Vec, keepAway = 0): OwAction | null {
    const goal = snapGoal(target, u.pos);
    const field = unitCostField(s, u);
    const far = goalDistance(s, u, goal);
    // Ranged units keep at range, measured along the path, so they don't park across a lake from the enemy.
    // Factions the woods shield (Thornwild) like to stop under the trees: worth a short detour.
    const woods =
      !unitDef(u).air && factionOf(s.factions?.[u.owner]).forestGuard > 0
        ? (p: Vec) => (inForest(s.map, p) ? FOREST_PULL : 0)
        : () => 0;
    const score = (p: Vec) => (keepAway > 0 ? Math.abs(far(p) - keepAway) : far(p)) - woods(p);
    const cands: { p: Vec; d: number }[] = [];
    for (let i = 0; i < field.cost.length; i++) {
      const c = field.cost[i]!;
      if (!(c <= u.movesLeft - 2)) continue;
      const p = { x: ((i % field.cols) + 0.5) * CELL, y: (Math.floor(i / field.cols) + 0.5) * CELL };
      cands.push({ p, d: score(p) });
    }
    // Ties broken relative to the unit's way toward the map centre (forward first, then one fixed
    // side), which is the same for both seats on a mirrored map. Scan order isn't.
    const cx = s.map.width / 2 - u.pos.x;
    const cy = s.map.height / 2 - u.pos.y;
    const fwd = (p: Vec) => (p.x - u.pos.x) * cx + (p.y - u.pos.y) * cy;
    const side = (p: Vec) => (p.x - u.pos.x) * cy - (p.y - u.pos.y) * cx;
    cands.sort((a, b) => a.d - b.d || fwd(b.p) - fwd(a.p) || side(a.p) - side(b.p));
    const here = score(u.pos);
    for (const c of cands.slice(0, 8)) {
      if (c.d >= here - 5) break;
      if (planMove(s, u, c.p, field)) return { type: 'move', unitId: u.id, to: c.p };
    }
    return null;
  }

  /** Is there room for a building of this radius here (ignoring the builder's reach)? */
  const siteClearFor = (s: OwState, p: Vec, r: number) =>
    Object.values(s.buildings).every((b) => dist(b.pos, p) >= buildingDef(b).radius + r + 4) &&
    Object.values(s.units).every((o) => dist(o.pos, p) >= unitDef(o).radius + r);

  function builderCommand(s: OwState, me: string, u: OwUnit): OwAction | null {
    // Builders are soft and precious: if an enemy could reach this one next turn, fall back to
    // the Sovereign (or the Hall) first.
    const threat = Object.values(s.units).some(
      (o) =>
        o.owner !== me &&
        !o.demon &&
        dist(o.pos, u.pos) < unitDef(o).move + unitDef(o).range + unitDef(o).radius + unitDef(u).radius + 20,
    );
    if (threat && u.movesLeft > 0) {
      const sov = Object.values(s.units).find((o) => o.owner === me && unitDef(o).sovereign);
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const home = sov?.pos ?? hall?.pos;
      if (home && dist(home, u.pos) > 60) return stepToward(s, u, home, 40);
    }
    // Builders with siege power (Skyhold's) knock down enemy buildings within reach.
    if ((unitDef(u).vsBuildings ?? 1) >= 2) {
      const wreck = attackableTargets(s, u).find((t) => !!s.buildings[t.id]);
      if (wreck) return { type: 'attack', unitId: u.id, targetId: wreck.id };
    }
    // A Coral-shaper launches the Fishing Boat (its stand-in for a granary): right here if there's
    // water beside it, else it swims to open water near home first.
    const boat = (unitDef(u).trains ?? []).find((id) => (UNIT_DEFS[id]?.foodBonus ?? 0) > 0);
    const have = ownedDefs(s, me);
    const boats = Object.values(s.units).filter((o) => o.owner === me && o.defId === boat).length;
    // Same place in the build order as a granary: after the barracks and the rift stone.
    const riftDone = have.includes('riftStone') || have.includes('riftAnchor') || !freeRift(s, me);
    if (
      boat &&
      boats < wantGranaries &&
      have.includes('barracks') &&
      riftDone &&
      (s.mana[me] ?? 0) >= calledCost(boat)
    ) {
      if (!canTrainFrom(s, u.id, boat)) return { type: 'trainFrom', unitId: u.id, defId: boat };
      // No water beside it: swim to open water near home (safest for an unarmed boat), if it can.
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const home = hall?.pos ?? u.pos;
      const r = (UNIT_DEFS[boat]?.radius ?? 14) + 2;
      const waters: Vec[] = [];
      for (let y = 20; y < s.map.height; y += 40)
        for (let x = 20; x < s.map.width; x += 40) {
          const p = { x, y };
          if (dist(p, home) < 700 && exactClearance(s.map, p, 'naval') >= r) waters.push(p);
        }
      waters.sort((a, b) => dist(a, home) - dist(b, home) || a.x - b.x || a.y - b.y);
      for (const w of waters.slice(0, 6)) {
        const step = u.movesLeft > 0 ? stepToward(s, u, w, 30) : null;
        if (step) return step;
      }
      // Can't get to any water: carry on with the build list rather than idle.
    }
    const want = nextBuild(s, me);
    if (!want) return null;
    const d = BUILDING_DEFS[want]!;
    if ((s.mana[me] ?? 0) < d.cost) return null;
    let goal: Vec | null;
    if (d.upgradeOf) {
      const base = Object.values(s.buildings).find(
        (b) => b.owner === me && b.defId === d.upgradeOf && b.remaining === 0,
      );
      goal = base?.pos ?? null;
    } else if (d.onRift) {
      goal = freeRiftsFor(s, me).sort((a, b) => dist(a, u.pos) - dist(b, u.pos))[0] ?? null;
    } else if (d.bridge) {
      // A bridge or pier to launch boats from: the nearest spot to home where one fits.
      const sites = bridgeSites(s, me);
      for (const p of sites.slice(0, 30))
        if (planBuild(s, u.id, want, p).ok) return { type: 'build', unitId: u.id, defId: want, pos: p };
      goal = sites[0] ?? null;
    } else if (d.onWater) {
      // Afloat: the nearest open water to home that's deep enough, within a sensible distance.
      if (unitDef(u).domain !== 'amphibious') return null;
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const base = hall?.pos ?? u.pos;
      const sites: Vec[] = [];
      for (let y = 20; y < s.map.height; y += 40)
        for (let x = 20; x < s.map.width; x += 40) {
          const p = { x, y };
          if (dist(p, base) < 900 && exactClearance(s.map, p, 'naval') >= d.radius + 2) sites.push(p);
        }
      sites.sort((a, b) => dist(a, base) - dist(b, base));
      for (const p of sites.slice(0, 40))
        if (planBuild(s, u.id, want, p).ok) return { type: 'build', unitId: u.id, defId: want, pos: p };
      goal = sites[0] ?? null;
    } else if (d.nearWater !== undefined || d.nearForest !== undefined) {
      // Needs a lake and/or a forest close by (the Granary): the nearest such open ground to home.
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const base = hall?.pos ?? u.pos;
      const sites: Vec[] = [];
      for (let y = 20; y < s.map.height; y += 40)
        for (let x = 20; x < s.map.width; x += 40) {
          const p = { x, y };
          if (
            dist(p, base) < 900 &&
            exactClearance(s.map, p, 'ground') >= d.radius + 2 &&
            !siteNeeds(s.map, d, p)
          )
            sites.push(p);
        }
      sites.sort((a, b) => dist(a, base) - dist(b, base) || a.x - b.x || a.y - b.y);
      for (const p of sites.slice(0, 40))
        if (planBuild(s, u.id, want, p).ok) return { type: 'build', unitId: u.id, defId: want, pos: p };
      goal = sites.find((p) => siteClearFor(s, p, d.radius)) ?? null;
    } else {
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const base = hall?.pos ?? u.pos;
      // Try a ring of sites around the hall, nearest the builder first. The ring starts facing the
      // enemy, so both seats search the same way on a mirrored map (a fixed start angle made the
      // west player build toward the enemy and the east player toward the wall).
      const facing = base.x < s.map.width / 2 ? 0 : Math.PI;
      const sites: Vec[] = [];
      for (let ring = 90; ring <= 210; ring += 60) {
        for (let k = 0; k < 12; k++)
          sites.push(
            roundVec({
              x: base.x + ring * Math.cos(facing + (k * Math.PI) / 6),
              y: base.y + ring * Math.sin(facing + (k * Math.PI) / 6),
            }),
          );
      }
      sites.sort((a, b) => dist(a, u.pos) - dist(b, u.pos));
      for (const p of sites)
        if (planBuild(s, u.id, want, p).ok) return { type: 'build', unitId: u.id, defId: want, pos: p };
      goal = sites[0] ?? null;
    }
    if (!goal) return null;
    if (planBuild(s, u.id, want, goal).ok) return { type: 'build', unitId: u.id, defId: want, pos: goal };
    // A rift out at sea: sail there (or ride a boat), and land beside it if it can't build from the water.
    if (d.onRift && !canReach(s, unitDef(u), u.pos, goal, BUILD_REACH + unitDef(u).radius)) {
      if (u.embarked) {
        const landing = landFor(s, u, goal, false);
        if (landing) return landing;
      }
      const ride = embarkFor(s, me, u, goal) ?? ferryFor(s, me, u, goal);
      if (ride) return ride;
    }
    return u.movesLeft > 0 ? stepToward(s, u, goal, d.radius + unitDef(u).radius + 10) : null;
  }

  function rebuildHall(s: OwState, me: string): OwAction | null {
    const sov = Object.values(s.units).find((u) => u.owner === me && unitDef(u).sovereign);
    if (!sov || sov.hasAttacked) return null;
    const hall = buildableBy(s, sov)[0];
    if (!hall || (s.mana[me] ?? 0) < buildCost(hall)) return null;
    for (let ring = 50; ring <= 170; ring += 40)
      for (let k = 0; k < 12; k++) {
        const p = roundVec({
          x: sov.pos.x + ring * Math.cos((k * Math.PI) / 6),
          y: sov.pos.y + ring * Math.sin((k * Math.PI) / 6),
        });
        if (planBuild(s, sov.id, hall.id, p).ok)
          return { type: 'build', unitId: sov.id, defId: hall.id, pos: p };
      }
    return null;
  }

  function trainCommand(s: OwState, me: string): OwAction | null {
    const units = Object.values(s.units).filter((u) => u.owner === me);
    const isCutOff = cutOff(s, me);
    // Counter-buy: weigh each option by how well it hurts the enemy's current army, per mana.
    const enemies = Object.values(s.units).filter((u) => u.owner !== me);
    const armorMix = enemies.reduce<Record<string, number>>((m, u) => {
      const a = unitDef(u).armor;
      m[a] = (m[a] ?? 0) + 1;
      return m;
    }, {});
    const total = Math.max(1, enemies.length);
    const offeredNow = Object.values(s.buildings)
      .filter((b) => b.owner === me && b.remaining === 0)
      .flatMap((b) => buildingDef(b).trains);
    const flierOffered = offeredNow.some((o) => UNIT_DEFS[o]?.air && (UNIT_DEFS[o]?.attack ?? 0) > 0);
    const value = (id: string) => {
      const d = UNIT_DEFS[id];
      if (!d) return -Infinity;
      if (d.builder) return 1000;
      // Food units (Tidecourt's Fishing Boats) stand in for granaries: as many as it wants granaries.
      if (d.foodBonus) return units.filter((u) => u.defId === id).length < wantGranaries ? 900 : -Infinity;
      const vsArmy = Object.entries(armorMix).reduce(
        (t, [armor, n]) => t + (damageMult(d, armor as keyof (typeof DAMAGE_TABLE)['melee']) * n) / total,
        0,
      );
      // Prefer strong units (cost) that can actually hurt what the enemy fields, and a mixed army:
      // each one of a kind we already have makes the next a little less tempting.
      const have = units.filter((u) => u.defId === id).length;
      // Cut off from the enemy, units that can't get there only defend: worth a quarter, and a
      // ferry is worth three times as much.
      const reach = !isCutOff || defReaches(s, me, id) ? 1 : 0.25;
      const ferry = d.keywords.includes('carry') && isCutOff && !flierOffered ? 3 : 1;
      return ((prefer[id] ?? 1) * d.cost * (0.25 + vsArmy) * reach * ferry) / (1 + diversity * have);
    };
    const builders = units.filter((u) => unitDef(u).builder).length;
    // Save for the next building when an idle builder is waiting on it.
    const want = nextBuild(s, me);
    // Thornwild: save for the Rite once there's a claimed rift to perform it on.
    // ...but not while an enemy army is bearing down: units first.
    const mySov = units.find((u) => unitDef(u).sovereign);
    // (Once she's standing on the rift, keep saving: the one rift is never far from the enemy.)
    const onRift = !!mySov && heldRifts(s, me).some((r) => dist(r, mySov.pos) <= 100);
    const underThreat = !onRift && !!mySov && enemies.filter((o) => dist(o.pos, mySov.pos) < 600).length >= 2;
    const riteReserve =
      factionOf(s.factions?.[me]).claimsRifts &&
      !(s.rites ?? []).some((r) => r.owner === me) &&
      heldRifts(s, me).length > 0 &&
      !underThreat
        ? RITE_COST
        : 0;
    // Save up for the best unit on offer (a Leviathan, a Brute, a Gryphon) rather than frittering
    // the mana on cheap ones every turn, unless enemies are at the door.
    const offered = [
      ...Object.values(s.buildings)
        .filter((b) => b.owner === me && b.remaining === 0)
        .flatMap((b) => buildingDef(b).trains),
      ...units.flatMap((t) => unitDef(t).trains ?? []),
    ].filter(
      (id) =>
        !UNIT_DEFS[id]?.builder && !(UNIT_DEFS[id]?.trains ?? []).length && (UNIT_DEFS[id]?.attack ?? 0) > 0,
    );
    const best = [...new Set(offered)].sort((a, c) => value(c) - value(a))[0];
    const bestCost = best ? trainPrice(best) : 0;
    const army = units.filter((u) => !unitDef(u).builder && !unitDef(u).sovereign).length;
    // Cut off from the enemy, keep saving for a unit that can get there even while raided, once
    // there are a few defenders: otherwise the mana all goes on more defenders.
    const mustSave = isCutOff && !!best && defReaches(s, me, best) && army >= 4;
    const saveFor =
      (saveUp || mustSave) && best && bestCost > (s.mana[me] ?? 0) && army >= 3 && (!underThreat || mustSave)
        ? bestCost
        : 0;
    // Fighters that can only get there by boat: keep the mana for them to embark (a few at a time).
    const theirs = homes(s, me).theirs;
    const sailors = units.filter((u) => {
      const ud = unitDef(u);
      return (
        !u.embarked &&
        !ud.builder &&
        !ud.sovereign &&
        !ud.air &&
        ud.attack > 0 &&
        !canReach(s, ud, u.pos, theirs, strikeRange(ud)) &&
        sailReaches(s, me, ud, theirs)
      );
    }).length;
    const sailReserve = Math.min(sailors, 3) * EMBARK_COST;
    const reserve =
      (want && builders > 0 ? (BUILDING_DEFS[want]?.cost ?? 0) : 0) + riteReserve + saveFor + sailReserve;
    // Cut off with fighters stuck at home who can't get there: a boat for them comes before saving.
    const carriers = units.filter((u) => unitDef(u).keywords.includes('carry')).length;
    const wantCarriers = isCutOff ? 3 : 1;
    const stuck = units.filter((u) => {
      const ud = unitDef(u);
      return !ud.builder && !ud.sovereign && !ud.air && ud.attack > 0 && !unitReaches(s, me, u);
    }).length;
    // A rift only a boat can reach, and a builder to take there: one boat is enough for that.
    const riftBoat = carriers === 0 && builders > 0 && !!seaRift(s, me);
    const boatFirst = (isCutOff && carriers < wantCarriers && stuck >= 3 * (carriers + 1)) || riftBoat;
    // Buy it before anything else takes the mana.
    if (boatFirst)
      for (const b of Object.values(s.buildings)) {
        if (b.owner !== me || b.remaining > 0 || b.trainedThisTurn) continue;
        const id = buildingDef(b).trains.find((t) => UNIT_DEFS[t]?.keywords.includes('carry'));
        if (id && (s.mana[me] ?? 0) >= (UNIT_DEFS[id]?.cost ?? 0) && !canTrain(s, b.id, id))
          return { type: 'train', buildingId: b.id, defId: id };
      }
    // Can launch one but can't afford it yet: save up (unless the enemy is at the door).
    const launcher = Object.values(s.buildings).some(
      (b) =>
        b.owner === me &&
        b.remaining === 0 &&
        buildingDef(b).trains.some((t) => UNIT_DEFS[t]?.keywords.includes('carry')),
    );
    if (boatFirst && launcher && !underThreat) return null;
    // Cut off and saved up enough for a unit that can get there? Train it now, before a cheaper one
    // elsewhere takes the mana. (Only when cut off: saving for the dearest unit is no good in general.)
    if (mustSave && best && bestCost <= (s.mana[me] ?? 0) - reserve + saveFor) {
      const at = Object.values(s.buildings).find(
        (b) =>
          b.owner === me &&
          b.remaining === 0 &&
          !b.trainedThisTurn &&
          buildingDef(b).trains.includes(best) &&
          !canTrain(s, b.id, best),
      );
      if (at) return { type: 'train', buildingId: at.id, defId: best };
    }
    // Every building's options together, best first: otherwise the first building raised (the
    // Hall) spends the mana before a better unit elsewhere (a Gryphon at the Aerie) gets a look.
    const choices = Object.values(s.buildings)
      .filter((b) => b.owner === me && b.remaining === 0 && !b.trainedThisTurn)
      .flatMap((b) =>
        buildingDef(b)
          .trains.filter((id) => (UNIT_DEFS[id]?.builder ? builders === 0 : true))
          .filter((id) => !UNIT_DEFS[id]?.keywords.includes('carry') || carriers < wantCarriers)
          .map((id) => ({ b, id, v: value(id) })),
      )
      .filter((c) => c.v !== -Infinity)
      .sort((x, y) => y.v - x.v);
    for (const { b, id } of choices) {
      const cost = trainPrice(id);
      const boat = boatFirst && !!UNIT_DEFS[id]?.keywords.includes('carry');
      if (!UNIT_DEFS[id]?.builder && (s.mana[me] ?? 0) - cost < (boat ? reserve - saveFor : reserve))
        continue;
      if (!canTrain(s, b.id, id)) return { type: 'train', buildingId: b.id, defId: id };
    }
    // Mobile trainers (Thornwild Elders): keep a couple of Elders, then call up the best unit.
    const elders = units.filter((u) => (unitDef(u).trains ?? []).length > 0 && !unitDef(u).sovereign).length;
    // One carrier (Thresher) for river work; a small fleet of them when our walkers are cut off.
    for (const t of units) {
      const options = (unitDef(t).trains ?? [])
        .filter((id) => ((UNIT_DEFS[id]?.trains ?? []).length > 0 ? elders < 2 : true))
        .filter((id) => !UNIT_DEFS[id]?.keywords.includes('carry') || carriers < wantCarriers)
        .sort(
          (a, c) =>
            (UNIT_DEFS[a]?.trains?.length ? -1 : 0) - (UNIT_DEFS[c]?.trains?.length ? -1 : 0) ||
            value(c) - value(a),
        );
      for (const id of options) {
        if ((s.mana[me] ?? 0) - calledCost(id) < reserve) continue;
        if (!canTrainFrom(s, t.id, id)) return { type: 'trainFrom', unitId: t.id, defId: id };
      }
    }
    return null;
  }

  function armyCommand(s: OwState, me: string, u: OwUnit, army: OwUnit[]): OwAction | null {
    const d = unitDef(u);
    // Convert a wounded enemy (always worth it), then heal if two or more friends need it.
    const convert = convertTargets(s, u).sort((a, b) => unitDef(b).cost - unitDef(a).cost)[0];
    if (convert) return { type: 'convert', unitId: u.id, targetId: convert.id };
    if (healTargets(s, u).length >= 2) return { type: 'heal', unitId: u.id };
    // Attack: prefer kills, then the most damage for the least retaliation. With tactics, focus
    // fire on the already wounded, so damage turns into kills.
    const score = (t: { id: string; hp: number }, p: NonNullable<ReturnType<typeof previewAttack>>) => {
      const tu = s.units[t.id];
      const wounded = tactics && tu ? (1 - tu.hp / unitDef(tu).hp) * 25 : 0;
      return (
        (p.kills ? 50 : 0) + p.damage - p.retaliation * 1.5 + wounded + (tu && unitDef(tu).sovereign ? 30 : 0)
      );
    };
    // Fire burns friends too: a Burn unit won't light it on its own side unless the shot kills.
    const scorchesFriends = (t: { id: string }) => {
      const tu = s.units[t.id] ?? s.buildings[t.id];
      return d.keywords.includes('burn') && !!tu && friendsInFire(s, me, tu.pos, u.id).length > 0;
    };
    // A Fighting deck strikes with whoever aboard hits hardest; the carrier takes any strike back.
    const striker = (id: string) => (d.keywords.includes('deck') ? deckStriker(s, u, id) : u) ?? u;
    const targets = attackableTargets(s, u)
      .map((t) => ({ t, p: previewAttack(s, striker(t.id), t.id, u)! }))
      .filter(({ p }) => !p.attackerDies || p.kills)
      .filter(({ t, p }) => p.kills || !scorchesFriends(t))
      .sort((a, b) => score(b.t, b.p) - score(a.t, a.p));
    if (targets[0]) return { type: 'attack', unitId: u.id, targetId: targets[0].t.id };
    if (d.keywords.includes('carry')) return carrierCommand(s, me, u);
    // Pyromancers: nothing to hit, but enemies are closing in (or it has already moved)? Set the
    // ground between them alight, so several fires make a wall.
    if (d.keywords.includes('burn') && !u.hasAttacked) {
      const sov = Object.values(s.units).find((o) => o.owner === me && unitDef(o).sovereign);
      const foe = Object.values(s.units)
        .filter((o) => o.owner !== me && !unitDef(o).air)
        .sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0];
      if (foe) {
        const dd = dist(foe.pos, u.pos);
        const reach = d.range + d.radius - 5;
        const defending = !!sov && dist(foe.pos, sov.pos) < 500;
        const burning = firesAt(s, foe.pos).some((f) => f.owner === me);
        if (dd > reach && dd <= reach + 220 && (u.movesLeft <= 0 || defending) && !burning) {
          const k = reach / dd;
          const pos = roundVec({
            x: u.pos.x + (foe.pos.x - u.pos.x) * k,
            y: u.pos.y + (foe.pos.y - u.pos.y) * k,
          });
          if (canScorch(s, u, pos) === null && friendsInFire(s, me, pos, u.id).length === 0)
            return { type: 'scorch', unitId: u.id, pos };
        }
      }
    }
    if (planRite(s, u).ok) return { type: 'rite', unitId: u.id };
    // The Elder Mother walks to a safe claimed rift to perform the Rite (Thornwild's second gate).
    if (d.keywords.includes('rite') && u.movesLeft > 0 && !(s.rites ?? []).some((r) => r.owner === me)) {
      const foes = Object.values(s.units).filter((o) => o.owner !== me);
      // Safe enough: our army outnumbers theirs around it (the one rift is always contested).
      const around = (list: OwUnit[], r: Vec) => list.filter((o) => dist(o.pos, r) < 400).length;
      const safe = heldRifts(s, me)
        .filter((r) => around(foes, r) === 0 || around(army, r) > around(foes, r) + 1)
        .sort((a, b) => dist(a, u.pos) - dist(b, u.pos))[0];
      // Enemies closing in before the Rite is done: fall back to the army.
      const close = foes.filter((o) => !unitDef(o).builder && dist(o.pos, u.pos) < 350);
      const friends = army.filter((o) => o.id !== u.id);
      if (close.length > 0 && friends.length > 0) {
        const cx = friends.reduce((t, o) => t + o.pos.x, 0) / friends.length;
        const cy = friends.reduce((t, o) => t + o.pos.y, 0) / friends.length;
        if (dist({ x: cx, y: cy }, u.pos) > 80) return stepToward(s, u, { x: cx, y: cy }, 40);
        return null;
      }
      if (safe && dist(safe, u.pos) > RIFT_SNAP / 2) return stepToward(s, u, safe, 0);
    }
    if (canForage(s, u)) return { type: 'forage', unitId: u.id };
    if (u.movesLeft <= 0 || d.sovereign || d.builder || (d.trains ?? []).length > 0) return null;
    const enemies = Object.values(s.units).filter((o) => o.owner !== me);
    const enemySov = enemies.find((o) => unitDef(o).sovereign);
    const mySov = Object.values(s.units).find((o) => o.owner === me && unitDef(o).sovereign);
    if (tactics) {
      // Pull back badly hurt units that enemies can reach next turn (toward a healer or the Sovereign).
      const reachable = (o: OwUnit) =>
        dist(o.pos, u.pos) < unitDef(o).move + unitDef(o).range + unitDef(o).radius + d.radius;
      if (
        u.hp <= d.hp * 0.35 &&
        enemies.some(reachable) &&
        !enemies.some((o) => unitDef(o).sovereign && reachable(o))
      ) {
        const healer = Object.values(s.units).find(
          (o) => o.owner === me && o.id !== u.id && unitDef(o).keywords.includes('heal'),
        );
        const home = healer?.pos ?? mySov?.pos;
        if (home && dist(home, u.pos) > 80) return stepToward(s, u, home, 40);
      }
      // Strike on the move: the best target it can reach and hit this turn, if the trade is good
      // and (until the army attacks) the target is near home or already in the fight.
      if (!u.hasAttacked) {
        const field = unitCostField(s, u);
        const options = enemies
          .filter((o) => dist(o.pos, u.pos) < u.movesLeft + d.range + 60)
          .map((o) => {
            const at = approachSpot(s, u, o.id, field);
            if (!at) return null;
            const mover = { ...u, pos: at, movedThisTurn: true };
            const p = previewAttack({ ...s, units: { ...s.units, [u.id]: mover } }, mover, o.id);
            return p && (!p.attackerDies || p.kills) ? { o, p } : null;
          })
          .filter((x): x is { o: OwUnit; p: NonNullable<ReturnType<typeof previewAttack>> } => !!x)
          .filter(
            ({ o }) =>
              army.length >= attackAt || (mySov && dist(o.pos, mySov.pos) < reach) || o.hp < unitDef(o).hp,
          )
          .sort((a, b) => score(b.o, b.p) - score(a.o, a.p));
        const best = options[0];
        if (best && score(best.o, best.p) > 0)
          return { type: 'moveAttack', unitId: u.id, targetId: best.o.id };
      }
    }
    const threats = mySov ? enemies.filter((o) => dist(o.pos, mySov.pos) < 450) : [];
    // Only units that can get at the enemy count toward an attack (on islands: fliers, ships,
    // swimmers). Cut off, a small strike force goes rather than waiting for a full army.
    const strikers = army.filter((o) => unitReaches(s, me, o));
    const meReach = strikers.some((o) => o.id === u.id);
    const isCutOff = cutOff(s, me);
    const enough = strikers.length >= (isCutOff ? Math.min(attackAt, 3) : attackAt);
    // Attack early when clearly stronger (by unit cost), so a side that's ahead but broke still
    // finishes the game instead of waiting forever to reach `attackAt`.
    const value = (us: OwUnit[]) => us.reduce((t, o) => t + unitDef(o).cost * (o.hp / unitDef(o).hp), 0);
    const enemyArmy = enemies.filter((o) => !unitDef(o).sovereign && !unitDef(o).builder);
    const ahead = strikers.length >= 3 && value(strikers) >= aheadBy * value(enemyArmy) + 6;
    const late = s.turn >= lateRound && strikers.length >= 2;
    // Camouflaged in a forest: lie in ambush until the army marches or the enemy comes to us.
    if (camouflaged(s, u) && threats.length === 0 && army.length < attackAt && !ahead) return null;
    let goal: Vec | undefined;
    if (threats.length > 0) goal = threats.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0]!.pos;
    else if (!meReach && (enough || ahead || late)) {
      // Can't get there itself: board a ferry if there is one (ferryFor below), else guard home.
      const carrier = Object.values(s.units).some(
        (o) => o.owner === me && unitDef(o).keywords.includes('carry'),
      );
      if (carrier) goal = enemySov?.pos;
    } else if (enough || ahead || late) {
      const near = enemies.filter((o) => dist(o.pos, u.pos) < d.move + d.range + 150 && !unitDef(o).air);
      goal = (near.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0] ?? enemySov)?.pos;
    } else if (factionOf(s.factions?.[me]).claimsRifts && !d.air) {
      // Rift-holding factions spread out to hold rift sites while they gather.
      // Claim rift sites: stand on an unclaimed one until your next turn starts, then move on.
      const held = heldRifts(s, me);
      const built = (r: Vec) => Object.values(s.buildings).some((b) => dist(b.pos, r) < 1);
      // Only our half of the map: lone claimers deep in enemy land just get picked off.
      const ours = (r: Vec) => !mySov || !enemySov || dist(r, mySov.pos) <= dist(r, enemySov.pos);
      const unclaimed = s.map.rifts.filter((r) => !built(r) && !held.some((h) => dist(h, r) < 1) && ours(r));
      if (unclaimed.some((r) => dist(r, u.pos) <= RIFT_HOLD_RADIUS - 10)) return null;
      const taken = new Set(
        unclaimed.filter((r) => army.some((o) => o.id !== u.id && dist(o.pos, r) <= RIFT_HOLD_RADIUS)),
      );
      goal = unclaimed.filter((r) => !taken.has(r)).sort((a, b) => dist(a, u.pos) - dist(b, u.pos))[0];
    }
    if (!goal && mySov && (stance === 'water' || stance === 'forest')) {
      // Hold the water (or the woods) on our side nearest the middle, spread over a few spots.
      const spots = haunts(s, me, stance === 'water' ? 'water' : 'forest', mySov.pos, enemySov?.pos);
      const i = army.findIndex((o) => o.id === u.id);
      const spot = spots.length ? spots[Math.max(0, i) % Math.min(spots.length, 4)]! : undefined;
      if (spot && dist(spot, u.pos) < 60) return null;
      goal = spot;
    }
    if (!goal && mySov) {
      // Muster in front of the Sovereign (dug in close round her, when holding).
      const dir = s.map.width / 2 > mySov.pos.x ? 1 : -1;
      goal = { x: mySov.pos.x + (stance === 'hold' ? 110 : 200) * dir, y: mySov.pos.y };
      // Holding: once in place, stand still so the line fortifies.
      if (stance === 'hold' && dist(goal, u.pos) < 140) return null;
    }
    if (!goal) return null;
    const keep = d.range > 100 ? d.range * 0.8 : 0;
    // Afloat: sail for the water nearest the goal, and land once close (or when it can go no further).
    if (u.embarked) {
      const landing = landFor(s, u, goal, false);
      if (landing) return landing;
      const water = standNear(s, d, goal);
      const step = u.movesLeft > 0 && water ? stepToward(s, u, water, 0) : null;
      return step ?? landFor(s, u, goal, true);
    }
    // The long way round the water? Take to it (from our bridge, or any shore), or climb aboard a
    // friendly carrier close by.
    const sail = embarkFor(s, me, u, goal);
    if (sail) return sail;
    const ride = ferryFor(s, me, u, goal);
    if (ride) return ride;
    return stepToward(s, u, goal, keep);
  }

  /**
   * Spots of water (or forest) on our half of the map, nearest the middle first, a fair way apart:
   * where a Tidecourt (Thornwild) army waits while it gathers.
   */
  const hauntCache = new Map<string, Vec[]>();
  function haunts(
    s: OwState,
    me: string,
    kind: 'water' | 'forest',
    mine: Vec,
    theirs: Vec | undefined,
  ): Vec[] {
    const key = `${s.map.id}:${me}:${kind}:${Math.round(mine.x / 200)},${Math.round(mine.y / 200)}`;
    const hit = hauntCache.get(key);
    if (hit) return hit;
    const mid = { x: s.map.width / 2, y: s.map.height / 2 };
    const ours = (p: Vec) => !theirs || dist(p, mine) < dist(p, theirs) - 150;
    const found: Vec[] = [];
    for (let y = 20; y < s.map.height; y += 40)
      for (let x = 20; x < s.map.width; x += 40) {
        const p = { x, y };
        const ok =
          kind === 'water'
            ? exactClearance(s.map, p, 'naval') >= 30
            : inForest(s.map, p) && exactClearance(s.map, p, 'ground') >= 20;
        if (ok && ours(p)) found.push(p);
      }
    found.sort((a, b) => dist(a, mid) - dist(b, mid) || a.x - b.x || a.y - b.y);
    const picked: Vec[] = [];
    for (const p of found) if (picked.every((q) => dist(p, q) >= 90)) picked.push(p);
    hauntCache.set(key, picked);
    return picked;
  }

  /** Board (or walk up to) a friendly empty carrier to cross water toward `goal`, if that's quicker. */
  function ferryFor(s: OwState, me: string, u: OwUnit, goal: Vec): OwAction | null {
    const d = unitDef(u);
    if (d.air || (d.domain !== undefined && d.domain !== 'ground')) return null;
    // Worth it when walking round costs much more than the crossing (and a good deal of ground).
    const straight = dist(u.pos, goal);
    const walk = goalDistance(s, u, goal)(u.pos);
    if (!(walk > straight * 1.6 && walk - straight > 250)) return null;
    const carriers = Object.values(s.units)
      .filter((c) => c.owner === me && aboard(c).length < capacityOf(unitDef(c)))
      .sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos));
    const ready = carriers.find((c) => canBoard(s, u.id, c.id) === null);
    if (ready) return { type: 'board', unitId: u.id, carrierId: ready.id };
    // Close by, or no way to walk there at all (an island)? Go and meet it at the water's edge.
    const cutOff = walk >= 1e5;
    const near = carriers.find((c) => cutOff || dist(c.pos, u.pos) < u.movesLeft + 60);
    if (!near) return null;
    const step = stepToward(s, u, near.pos, unitDef(near).radius + d.radius + 8);
    return step;
  }

  /**
   * A carrier (the Thresher): with a rider aboard, swim toward the enemy and land it on the far
   * shore; empty, keep close to a land unit that has a long walk ahead.
   */
  /** Carriers that already waited for more riders, with how many were aboard then. */
  const waited = new Map<string, number>();
  function carrierCommand(s: OwState, me: string, u: OwUnit): OwAction | null {
    const enemySov = Object.values(s.units).find((o) => o.owner !== me && unitDef(o).sovereign);
    const riders = aboard(u);
    // Room for more and friends close by who'd ride? Wait one turn for them to climb aboard.
    if (
      riders.length &&
      !riders.some((r) => unitDef(r).builder) &&
      riders.length < capacityOf(unitDef(u)) &&
      waited.get(u.id) !== riders.length
    ) {
      const room = unitDef(u).radius + 140;
      const more = Object.values(s.units).some((o) => {
        const od = unitDef(o);
        return (
          o.owner === me &&
          !od.air &&
          (od.domain ?? 'ground') === 'ground' &&
          !od.builder &&
          !od.sovereign &&
          od.attack > 0 &&
          dist(o.pos, u.pos) < room
        );
      });
      if (more) {
        waited.set(u.id, riders.length);
        return null;
      }
    }
    // A builder aboard: take it to the rift out at sea and land it beside it.
    const mason = riders.find((r) => unitDef(r).builder);
    const rock = mason ? seaRift(s, me) : undefined;
    if (mason && rock) {
      const spot = unloadSpots(s, u.id, mason.id).sort((a, b) => dist(a, rock) - dist(b, rock))[0];
      if (spot && dist(spot, rock) < BUILD_REACH + unitDef(mason).radius + 40)
        return { type: 'unload', carrierId: u.id, to: spot, riderId: mason.id };
      return u.movesLeft > 0 ? stepToward(s, u, rock, 0) : null;
    }
    if (riders.length) {
      // Carry the riders to the nearest enemy on land (or their Sovereign), and land them one by one.
      const foe = Object.values(s.units)
        .filter((o) => o.owner !== me && !unitDef(o).air && (unitDef(o).domain ?? 'ground') !== 'naval')
        .sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0];
      const goal = foe?.pos ?? enemySov?.pos;
      if (!goal) return null;
      const best = unloadSpots(s, u.id).sort((a, b) => dist(a, goal) - dist(b, goal))[0];
      // Land close to it, or wherever is nearest once the carrier can swim no further this turn.
      if (best && (dist(best, goal) < 450 || (u.movesLeft <= 0 && dist(best, goal) < dist(u.pos, goal))))
        return { type: 'unload', carrierId: u.id, to: best };
      return u.movesLeft > 0 ? stepToward(s, u, goal, 0) : null;
    }
    if (u.movesLeft <= 0) return null;
    // Wait by the nearest friend facing a long walk round the water.
    const goal = enemySov?.pos;
    if (!goal) return null;
    const walker = Object.values(s.units)
      .filter((o) => o.owner === me && !unitDef(o).air && (unitDef(o).domain ?? 'ground') === 'ground')
      // Builders too, when there's a rift out at sea for them.
      .filter((o) => (!unitDef(o).builder || !!seaRift(s, me)) && !unitDef(o).sovereign)
      .filter((o) => {
        const walk = goalDistance(s, o, goal)(o.pos);
        return walk > dist(o.pos, goal) * 1.6 && walk - dist(o.pos, goal) > 250;
      })
      .sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0];
    if (!walker || dist(walker.pos, u.pos) < unitDef(u).radius + unitDef(walker).radius + 20) return null;
    return stepToward(s, u, walker.pos, unitDef(u).radius + unitDef(walker).radius + 10);
  }

  function overworldCommand(s: MatchState): MatchCommand {
    const me = activePlayer(s);
    // Decide on what this seat can see: hidden Treewalkers in the woods aren't there for it.
    const ow = seenBy(s.ow, me);
    const key = `${ow.turn}:${me}`;
    if (key !== doneKey) {
      doneKey = key;
      done = new Set();
    }
    // Cinder: a demon by the gate and the mana to spare? Drag it up and send it at the enemy.
    if (typeof canPact(s, me) !== 'string') return { type: 'pact' };
    // Hall razed? The Sovereign raises it again first thing, right where it stands.
    const rebuild = rebuildHall(ow, me);
    if (rebuild) return { type: 'ow', cmd: rebuild };
    const train = trainCommand(ow, me);
    if (train) return { type: 'ow', cmd: train };
    const mine = Object.values(ow.units).filter((u) => u.owner === me && !done.has(u.id));
    const army = Object.values(ow.units).filter(
      (u) =>
        u.owner === me &&
        !unitDef(u).builder &&
        !unitDef(u).sovereign &&
        !(unitDef(u).trains ?? []).length &&
        unitDef(u).attack > 0,
    );
    for (const u of mine) {
      // Unarmed food boats stay home, safe on the water where they were launched. (Unarmed ferries sail.)
      if (unitDef(u).attack <= 0 && !unitDef(u).keywords.includes('carry')) continue;
      const cmd =
        unitDef(u).builder && !u.hasAttacked ? builderCommand(ow, me, u) : armyCommand(ow, me, u, army);
      // One move per unit per turn (then it may still attack), so a stuck plan can't loop forever.
      const moving = cmd?.type === 'move' || cmd?.type === 'moveAttack';
      // A plan made blind can bump into an unseen Treewalker: drop it and move on.
      if (cmd && ow !== s.ow && !applyOwCommand(s.ow, cmd).ok) {
        done.add(u.id);
        continue;
      }
      if (cmd && !(moving && done.has(`${u.id}:m`))) {
        if (moving) done.add(`${u.id}:m`);
        return { type: 'ow', cmd };
      }
      done.add(u.id);
    }
    // A skirmish has no Hell: the turn just ends.
    return { type: s.battle ? 'endTurn' : 'enterHell' };
  }

  return {
    name: 'greedy',
    nextCommand(s, rng) {
      if (s.phase === 'overworld') return overworldCommand(s);
      const cmd = hell.nextCommand(s.hell, rng);
      return cmd.type === 'endTurn' ? { type: 'endTurn' } : { type: 'hell', cmd };
    },
  };
}

/**
 * Faction bots. A flavour bot plays its faction's style (and should still play well); an optimal
 * bot is whatever settings won most often in the sims (see docs/roadmap.md, M8).
 */
/** Skyhold raises its (cheap) Aerie second: Gryphon Riders are the faction's air superiority. */
const SKY_ORDER = ['barracks', 'aerie', 'riftStone', 'granary', 'riftAnchor', 'harbor', 'bridge'];

export const FACTION_BOT_OPTIONS: Record<string, MatchBotOptions> = {
  /** Skyhold: dig in round the Sovereign (a still line fortifies), an Aerie early, then march. */
  'sky-flavour': {
    stance: 'hold',
    attackAt: 8,
    order: SKY_ORDER,
    prefer: { 'sky-spearman': 1.4, 'sky-longbow': 1.3, 'sky-gryphon': 1.2 },
  },
  'sky-optimal': {
    stance: 'hold',
    order: SKY_ORDER,
    attackAt: 10,
    granaries: 2,
    aheadBy: 2,
    prefer: { 'sky-spearman': 1.4, 'sky-longbow': 1.3, 'sky-gryphon': 1.2 },
  },
  /** Cinder Throne: a Thrall horde, at the enemy early and pressing whenever it's ahead. */
  'cin-flavour': {
    attackAt: 5,
    aheadBy: 1.2,
    lateRound: 15,
    reach: 700,
    prefer: { 'cin-thrall': 2, 'cin-brute': 1.2 },
  },
  'cin-optimal': { aheadBy: 1.2, lateRound: 15, reach: 700 },
  /** Tidecourt: a Harbor early, Leviathans on the water, and strikes outward from it. */
  'tide-flavour': {
    attackAt: 8,
    order: ['barracks', 'harbor', 'riftStone', 'granary', 'riftAnchor', 'aerie'],
    reach: 800,
    prefer: { 'tide-leviathan': 1.5, 'tide-siren': 1.2 },
  },
  'tide-optimal': { attackAt: 8, saveUp: false },
  /** Thornwild: the woods held, hidden, and strikes outward from them. */
  'thorn-flavour': { stance: 'forest', saveUp: false, reach: 800, prefer: { 'thorn-treewalker': 1.3 } },
  'thorn-optimal': { saveUp: false, attackAt: 8 },
};

export const MATCH_BOTS: Record<string, () => MatchBot> = {
  greedy: () => greedyMatchBot(),
  /** Difficulty levels for play against the computer. */
  normal: () => ({ ...greedyMatchBot(), name: 'normal' }),
  easy: () => ({ ...greedyMatchBot({ tactics: false, attackAt: 8 }), name: 'easy' }),
  rush: () => ({ ...greedyMatchBot({ attackAt: 3, granaries: 0, anchor: false }), name: 'rush' }),
  turtle: () => ({ ...greedyMatchBot({ attackAt: 10, granaries: 2 }), name: 'turtle' }),
  /** Faction bots: flavour (the faction's style) and optimal (what won most in the sims). */
  ...Object.fromEntries(
    Object.entries(FACTION_BOT_OPTIONS).map(([name, o]) => [name, () => ({ ...greedyMatchBot(o), name })]),
  ),
  /** Does nothing but pass (the tutorial's sparring partner). */
  passive: () => ({
    name: 'passive',
    nextCommand: (s) => ({ type: s.phase === 'hell' ? 'endTurn' : 'enterHell' }),
  }),
};
