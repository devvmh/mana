import {
  activePlayer,
  canPact,
  attackableTargets,
  buildingDef,
  buildableBy,
  buildCost,
  canTrain,
  CELL,
  dist,
  BUILDING_DEFS,
  approachSpot,
  cellIndex,
  roundVec,
  calledCost,
  camouflaged,
  unloadSpots,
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

const OW_ORDER = ['barracks', 'riftStone', 'granary', 'riftAnchor', 'aerie', 'harbor'] as const;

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

  /** Which building (def id) a builder should go for next, if any. */
  function nextBuild(s: OwState, me: string): string | null {
    const role = nextRole(s, me);
    return role ? forRole(s, me, role) : null;
  }

  const freeRift = (s: OwState) =>
    s.map.rifts.some((r) => Object.values(s.buildings).every((b) => dist(b.pos, r) > 1));

  function nextRole(s: OwState, me: string): string | null {
    const have = ownedDefs(s, me);
    const count = (id: string) => have.filter((d) => d === id).length;
    for (const id of order) {
      if (!forRole(s, me, id)) continue; // this faction has no such building
      if (id === 'granary' && count('granary') >= wantGranaries) continue;
      if (id === 'riftAnchor' && (!wantAnchor || count('riftAnchor') > 0 || count('riftStone') === 0))
        continue;
      if (id === 'riftStone' && (count('riftStone') + count('riftAnchor') >= 1 || !freeRift(s))) continue;
      if ((id === 'barracks' || id === 'aerie' || id === 'harbor') && count(id) > 0) continue;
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
    // A Coral-shaper launches the Fishing Boat (its stand-in for a granary): right here if there's
    // water beside it, else it swims to open water near home first.
    const boat = (unitDef(u).trains ?? []).find((id) => (UNIT_DEFS[id]?.foodBonus ?? 0) > 0);
    const have = ownedDefs(s, me);
    const boats = Object.values(s.units).filter((o) => o.owner === me && o.defId === boat).length;
    // Same place in the build order as a granary: after the barracks and the rift stone.
    const riftDone = have.includes('riftStone') || have.includes('riftAnchor') || !freeRift(s);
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
      const taken = Object.values(s.buildings).map((b) => b.pos);
      const free = s.map.rifts.filter((r) => taken.every((t) => dist(t, r) > 1));
      goal = free.sort((a, b) => dist(a, u.pos) - dist(b, u.pos))[0] ?? null;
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
    // Counter-buy: weigh each option by how well it hurts the enemy's current army, per mana.
    const enemies = Object.values(s.units).filter((u) => u.owner !== me);
    const armorMix = enemies.reduce<Record<string, number>>((m, u) => {
      const a = unitDef(u).armor;
      m[a] = (m[a] ?? 0) + 1;
      return m;
    }, {});
    const total = Math.max(1, enemies.length);
    const value = (id: string) => {
      const d = UNIT_DEFS[id];
      if (!d) return -Infinity;
      if (d.builder) return 1000;
      // Food units (Tidecourt's Fishing Boats) stand in for granaries: as many as it wants granaries.
      if (d.foodBonus) return units.filter((u) => u.defId === id).length < wantGranaries ? 900 : -Infinity;
      const vsArmy = Object.entries(armorMix).reduce(
        (t, [armor, n]) =>
          t + (DAMAGE_TABLE[d.attackType][armor as keyof (typeof DAMAGE_TABLE)['melee']] * n) / total,
        0,
      );
      // Prefer strong units (cost) that can actually hurt what the enemy fields, and a mixed army:
      // each one of a kind we already have makes the next a little less tempting.
      const have = units.filter((u) => u.defId === id).length;
      return ((prefer[id] ?? 1) * d.cost * (0.25 + vsArmy)) / (1 + diversity * have);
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
    // Save up for the best unit on offer (a Leviathan, a Brute, a Griffon) rather than frittering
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
    const bestCost = best ? (UNIT_DEFS[best]?.cost ?? 0) : 0;
    const army = units.filter((u) => !unitDef(u).builder && !unitDef(u).sovereign).length;
    const saveFor =
      saveUp && best && bestCost > (s.mana[me] ?? 0) && army >= 3 && !underThreat ? bestCost : 0;
    const reserve = (want && builders > 0 ? (BUILDING_DEFS[want]?.cost ?? 0) : 0) + riteReserve + saveFor;
    for (const b of Object.values(s.buildings)) {
      if (b.owner !== me || b.remaining > 0 || b.trainedThisTurn) continue;
      const options = buildingDef(b)
        .trains.filter((id) => (UNIT_DEFS[id]?.builder ? builders === 0 : true))
        .sort((a, c) => value(c) - value(a));
      for (const id of options) {
        if (value(id) === -Infinity) continue;
        const cost = UNIT_DEFS[id]?.cost ?? 0;
        if (!UNIT_DEFS[id]?.builder && (s.mana[me] ?? 0) - cost < reserve) continue;
        if (!canTrain(s, b.id, id)) return { type: 'train', buildingId: b.id, defId: id };
      }
    }
    // Mobile trainers (Thornwild Elders): keep a couple of Elders, then call up the best unit.
    const elders = units.filter((u) => (unitDef(u).trains ?? []).length > 0 && !unitDef(u).sovereign).length;
    // One carrier (Thresher) for river work at most: the bot doesn't ferry troops yet.
    const carriers = units.filter((u) => unitDef(u).keywords.includes('carry')).length;
    for (const t of units) {
      const options = (unitDef(t).trains ?? [])
        .filter((id) => ((UNIT_DEFS[id]?.trains ?? []).length > 0 ? elders < 2 : true))
        .filter((id) => !UNIT_DEFS[id]?.keywords.includes('carry') || carriers < 1)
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
    const targets = attackableTargets(s, u)
      .map((t) => ({ t, p: previewAttack(s, u, t.id)! }))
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
        const burning = (s.burns ?? []).some((f) => f.owner === me && dist(f.pos, foe.pos) < f.r);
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
    // Attack early when clearly stronger (by unit cost), so a side that's ahead but broke still
    // finishes the game instead of waiting forever to reach `attackAt`.
    const value = (us: OwUnit[]) => us.reduce((t, o) => t + unitDef(o).cost * (o.hp / unitDef(o).hp), 0);
    const enemyArmy = enemies.filter((o) => !unitDef(o).sovereign && !unitDef(o).builder);
    const ahead = army.length >= 3 && value(army) >= aheadBy * value(enemyArmy) + 6;
    const late = s.turn >= lateRound && army.length >= 2;
    // Camouflaged in a forest: lie in ambush until the army marches or the enemy comes to us.
    if (camouflaged(s, u) && threats.length === 0 && army.length < attackAt && !ahead) return null;
    let goal: Vec | undefined;
    if (threats.length > 0) goal = threats.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0]!.pos;
    else if (army.length >= attackAt || ahead || late) {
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
    // The long way round the water? Climb aboard a friendly carrier close by (a Thresher).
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
      .filter((c) => c.owner === me && unitDef(c).keywords.includes('carry') && !c.cargo)
      .sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos));
    const ready = carriers.find((c) => canBoard(s, u.id, c.id) === null);
    if (ready) return { type: 'board', unitId: u.id, carrierId: ready.id };
    const near = carriers.find((c) => dist(c.pos, u.pos) < u.movesLeft + 60);
    if (!near) return null;
    const step = stepToward(s, u, near.pos, unitDef(near).radius + d.radius + 8);
    return step;
  }

  /**
   * A carrier (the Thresher): with a rider aboard, swim toward the enemy and land it on the far
   * shore; empty, keep close to a land unit that has a long walk ahead.
   */
  function carrierCommand(s: OwState, me: string, u: OwUnit): OwAction | null {
    const enemySov = Object.values(s.units).find((o) => o.owner !== me && unitDef(o).sovereign);
    if (u.cargo) {
      // Carry the rider to the nearest enemy on land (or their Sovereign).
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
      .filter((o) => !unitDef(o).builder && !unitDef(o).sovereign)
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
      // Unarmed food boats stay home, safe on the water where they were launched.
      if (unitDef(u).attack <= 0) continue;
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
    return { type: 'enterHell' };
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
export const FACTION_BOT_OPTIONS: Record<string, MatchBotOptions> = {
  /** Skyhold: dig in round the Sovereign (a still line fortifies), then march with eight. */
  'sky-flavour': { stance: 'hold', attackAt: 8, prefer: { 'sky-spearman': 1.4, 'sky-longbow': 1.3 } },
  'sky-optimal': {
    stance: 'hold',
    attackAt: 10,
    granaries: 2,
    aheadBy: 2,
    prefer: { 'sky-spearman': 1.4, 'sky-longbow': 1.3 },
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
