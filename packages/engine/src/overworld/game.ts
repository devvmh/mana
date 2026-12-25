import { seedRng } from '../rng.ts';
import { dist, roundVec } from './geometry.ts';
import { RIVER_CROSSING } from './maps.ts';
import {
  type CostField,
  costField,
  exactClearance,
  findPath,
  type MoveQuery,
  type PathResult,
} from './nav.ts';
import { BUILDING_DEFS, factionOf, UNIT_DEFS } from '../factions/index.ts';
import {
  DAMAGE_TABLE,
  FORTIFY_FACTOR,
  RETALIATION_FACTOR,
  SKIRMISH_ARMY,
  SPLASH_FACTOR,
  SPLASH_RADIUS,
} from './roster.ts';
import type {
  ArmorType,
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

export const unitDef = (u: Pick<OwUnit, 'defId'>): UnitDef => {
  const d = UNIT_DEFS[u.defId];
  if (!d) throw new Error(`unknown unit def ${u.defId}`);
  return d;
};

export const buildingDef = (b: Pick<OwBuilding, 'defId'>): BuildingDef => {
  const d = BUILDING_DEFS[b.defId];
  if (!d) throw new Error(`unknown building def ${b.defId}`);
  return d;
};

/** Burn zones (Pyromancers): radius, damage per turn ended inside, and owner turns they last. */
export const BURN_RADIUS = 60;
export const BURN_DAMAGE = 2;
export const BURN_TURNS = 2;

/** How far from a builder's edge it can lay a foundation's edge. */
export const BUILD_REACH = 50;
/** A rift-site building snaps to a rift within this distance of where you tap. */
export const RIFT_SNAP = 40;

function baseState(seed: string, map: OwMap, playerOrder: string[]): OwState {
  return {
    version: 0,
    seed,
    rng: seedRng(seed),
    map,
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
  const map = opts.map ?? RIVER_CROSSING;
  const s = baseState(opts.seed, map, opts.players ?? ['p1', 'p2']);
  s.playerOrder.forEach((owner, seat) => {
    const start = map.starts[seat];
    if (!start) return;
    const faction = factionOf(opts.factions?.[owner]);
    s.factions[owner] = faction.id;
    const f = seatFacing(map, start);
    const at = (dx: number, dy: number) => ({ x: start.x + dx * f, y: start.y + dy * f });
    const hall = faction.start.hall;
    addBuilding(s, owner, hall.defId, at(hall.dx, hall.dy), 0);
    for (const slot of faction.start.army) addUnit(s, owner, slot.defId, at(slot.dx, slot.dy));
    s.mana[owner] = faction.start.mana;
  });
  return s;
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
    : Object.values(s.buildings).map((b) => ({ pos: b.pos, r: buildingDef(b).radius }));
  return {
    from: u.pos,
    radius: d.radius,
    air: d.air,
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
};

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
    };
  }
  return null;
}

const allTargets = (s: OwState): Target[] =>
  [...Object.keys(s.units), ...Object.keys(s.buildings)].map((id) => targetOf(s, id)!).filter(Boolean);

/** Edge-to-edge distance between a unit and a target. */
export const gap = (a: OwUnit, b: Target | OwUnit): number => {
  const rb = 'radius' in b ? b.radius : unitDef(b).radius;
  return dist(a.pos, b.pos) - unitDef(a).radius - rb;
};

export const canHit = (attacker: UnitDef, armor: ArmorType): boolean =>
  DAMAGE_TABLE[attacker.attackType][armor] > 0;

export function inRange(a: OwUnit, b: Target): boolean {
  return gap(a, b) <= unitDef(a).range + 0.01;
}

/** Damage unit `a` deals to target `b`, before any retaliation. Deterministic. */
export function damage(a: OwUnit, b: Target, factor = 1): number {
  const mult = DAMAGE_TABLE[unitDef(a).attackType][b.armor];
  if (mult <= 0) return 0;
  const fort = b.fortified ? FORTIFY_FACTOR : 1;
  return Math.max(1, Math.round(unitDef(a).attack * mult * fort * factor));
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
    const ambush = unitDef(a).keywords.includes('ambush');
    if (
      !ambush &&
      !db.keywords.includes('stiff') &&
      canHit(db, aTarget.armor) &&
      gap(bu, aTarget) <= db.range + 0.01
    ) {
      ret = damage(bu, aTarget, RETALIATION_FACTOR);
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

export function attackableTargets(s: OwState, u: OwUnit): Target[] {
  if (!canActOw(s, u) || u.hasAttacked) return [];
  const d = unitDef(u);
  return allTargets(s).filter((o) => o.owner !== u.owner && canHit(d, o.armor) && inRange(u, o));
}

function removeTarget(s: OwState, id: string, events: OwEvent[]) {
  const u = s.units[id];
  if (u) {
    delete s.units[id];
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
function siteClear(s: OwState, p: Vec, r: number, ignoreBuildingId?: string): boolean {
  if (p.x < r || p.y < r || p.x > s.map.width - r || p.y > s.map.height - r) return false;
  if (exactClearance(s.map, p) < r) return false;
  if (Object.values(s.units).some((u) => !unitDef(u).air && dist(u.pos, p) < unitDef(u).radius + r))
    return false;
  return Object.values(s.buildings).every(
    (b) => b.id === ignoreBuildingId || dist(b.pos, p) >= buildingDef(b).radius + r + 4,
  );
}

export type BuildPlan = { ok: true; pos: Vec; upgradeId: string | null } | { ok: false; error: string };

/** Validate a build order and resolve where it lands (rift snapping, in-place upgrades). */
export function planBuild(s: OwState, unitId: string, defId: string, at: Vec): BuildPlan {
  const u = s.units[unitId];
  const d = BUILDING_DEFS[defId];
  if (!d || d.buildTurns === 0) return { ok: false, error: 'unknown building' };
  if (u && d.faction !== (s.factions?.[u.owner] ?? 'generic'))
    return { ok: false, error: 'not your faction’s building' };
  if (!u || u.owner !== s.activePlayer || s.status !== 'playing')
    return { ok: false, error: 'not your unit' };
  if (!unitDef(u).builder) return { ok: false, error: 'only builders can build' };
  if (u.hasAttacked) return { ok: false, error: 'this builder already acted this turn' };
  if ((s.mana[u.owner] ?? 0) < d.cost) return { ok: false, error: `needs ${d.cost} mana` };
  const reach = (pos: Vec, r: number) => dist(u.pos, pos) - unitDef(u).radius - r <= BUILD_REACH;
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
  if (!siteClear(s, pos, d.radius)) return { ok: false, error: 'no room there' };
  return { ok: true, pos, upgradeId: null };
}

/** Where a freshly trained unit appears: the first clear spot on a ring around the building. */
export function trainSpot(s: OwState, b: OwBuilding, defId: string): Vec | null {
  const d = UNIT_DEFS[defId];
  if (!d) return null;
  const r = buildingDef(b).radius + d.radius + 6;
  const facing = b.pos.x < s.map.width / 2 ? 0 : Math.PI;
  for (const ring of [r, r + d.radius * 2 + 6]) {
    for (let i = 0; i < 18; i++) {
      // Alternate either side of "towards the enemy" so new troops step forward first.
      const k = i % 2 === 0 ? i / 2 : -(i + 1) / 2;
      const a = facing + (k * Math.PI) / 9;
      const p = roundVec({ x: b.pos.x + ring * Math.cos(a), y: b.pos.y + ring * Math.sin(a) });
      const okTerrain = d.air || exactClearance(s.map, p) >= d.radius;
      const inMap =
        p.x > d.radius && p.y > d.radius && p.x < s.map.width - d.radius && p.y < s.map.height - d.radius;
      const free =
        Object.values(s.units).every(
          (o) => unitDef(o).air !== d.air || dist(o.pos, p) >= unitDef(o).radius + d.radius,
        ) &&
        (d.air ||
          Object.values(s.buildings).every((o) => dist(o.pos, p) >= buildingDef(o).radius + d.radius));
      if (okTerrain && inMap && free) return p;
    }
  }
  return null;
}

export function canTrain(s: OwState, buildingId: string, defId: string): string | null {
  const b = s.buildings[buildingId];
  if (!b || b.owner !== s.activePlayer || s.status !== 'playing') return 'not your building';
  const bd = buildingDef(b);
  if (b.remaining > 0) return 'still under construction';
  if (!bd.trains.includes(defId)) return `${bd.name} can't train that`;
  if (b.trainedThisTurn) return 'already trained this turn';
  const cost = UNIT_DEFS[defId]?.cost ?? Infinity;
  if ((s.mana[b.owner] ?? 0) < cost) return `needs ${cost} mana`;
  if (!trainSpot(s, b, defId)) return 'no room to place the unit';
  return null;
}

/** Totals from a player's finished buildings, read by the match layer to drive Hell. */
export function economyOf(
  s: OwState,
  player: string,
): { foodBonus: number; manaIncome: number; anchor: boolean } {
  let foodBonus = 0;
  let manaIncome = 0;
  let anchor = false;
  for (const b of Object.values(s.buildings)) {
    if (b.owner !== player || b.remaining > 0) continue;
    const d = buildingDef(b);
    foodBonus += d.foodBonus;
    manaIncome += d.manaIncome;
    anchor ||= d.anchor;
  }
  return { foodBonus, manaIncome, anchor };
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
    case 'move': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== s.activePlayer) return fail('not your unit');
      if (u.movesLeft <= 0) return fail('no movement left');
      const plan = planMove(s, u, roundVec(cmd.to));
      if (!plan) return fail('cannot reach there');
      u.pos = roundVec(cmd.to);
      u.movesLeft = Math.max(0, Math.round((u.movesLeft - plan.cost) * 100) / 100);
      u.movedThisTurn = true;
      u.fortified = false;
      events.push({ t: 'moved', unitId: u.id, path: plan.path.map(roundVec), cost: plan.cost });
      break;
    }
    case 'attack': {
      const a = s.units[cmd.unitId];
      if (!a || a.owner !== s.activePlayer) return fail('not your unit');
      const b = targetOf(s, cmd.targetId);
      if (!b || b.owner === a.owner) return fail('no such enemy');
      if (a.hasAttacked) return fail('already attacked this turn');
      if (!attackableTargets(s, a).some((t) => t.id === b.id)) return fail('target out of range');
      const p = previewAttack(s, a, b.id)!;
      const splashed = unitDef(a).keywords.includes('splash') ? splashTargets(s, a, b) : [];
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
      if (kw.includes('burn')) {
        const burn = {
          id: `f${s.nextId++}`,
          owner: a.owner,
          pos: roundVec(b.pos),
          r: BURN_RADIUS,
          damage: BURN_DAMAGE,
          turnsLeft: BURN_TURNS,
        };
        s.burns = [...(s.burns ?? []), burn];
        events.push({ t: 'burnStarted', burnId: burn.id, pos: burn.pos, owner: a.owner });
      }
      break;
    }
    case 'build': {
      const plan = planBuild(s, cmd.unitId, cmd.defId, cmd.pos);
      if (!plan.ok) return fail(plan.error);
      const u = s.units[cmd.unitId]!;
      const d = BUILDING_DEFS[cmd.defId]!;
      s.mana[u.owner] = (s.mana[u.owner] ?? 0) - d.cost;
      let b: OwBuilding;
      if (plan.upgradeId) {
        b = s.buildings[plan.upgradeId]!;
        b.defId = d.id;
        b.remaining = d.buildTurns;
        b.hp = Math.min(d.hp, b.hp + (d.hp - buildingDef({ defId: d.upgradeOf ?? d.id }).hp));
      } else {
        b = addBuilding(s, u.owner, d.id, plan.pos, d.buildTurns);
      }
      u.hasAttacked = true;
      u.movesLeft = 0;
      events.push({ t: 'buildStarted', buildingId: b.id, defId: d.id, owner: u.owner, cost: d.cost });
      break;
    }
    case 'train': {
      const why = canTrain(s, cmd.buildingId, cmd.defId);
      if (why) return fail(why);
      const b = s.buildings[cmd.buildingId]!;
      const cost = UNIT_DEFS[cmd.defId]!.cost;
      const spot = trainSpot(s, b, cmd.defId)!;
      s.mana[b.owner] = (s.mana[b.owner] ?? 0) - cost;
      b.trainedThisTurn = true;
      const u = addUnit(s, b.owner, cmd.defId, spot, true);
      events.push({ t: 'trained', unitId: u.id, defId: cmd.defId, buildingId: b.id, cost });
      break;
    }
    case 'endTurn': {
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer) continue;
        u.fortified = !u.movedThisTurn;
      }
      // Burn: ground units ending their turn in enemy fire take damage.
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer || unitDef(u).air) continue;
        const fire = (s.burns ?? []).filter(
          (f) => f.owner !== u.owner && dist(f.pos, u.pos) <= f.r + unitDef(u).radius,
        );
        if (fire.length === 0) continue;
        const dmg = Math.max(...fire.map((f) => f.damage));
        u.hp -= dmg;
        events.push({ t: 'burned', unitId: u.id, damage: dmg, killed: u.hp <= 0 });
        if (u.hp <= 0) removeTarget(s, u.id, events);
      }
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
        u.movesLeft = unitDef(u).move;
        u.hasAttacked = false;
        u.movedThisTurn = false;
      }
      for (const b of Object.values(s.buildings)) {
        if (b.owner !== pid) continue;
        b.trainedThisTurn = false;
        if (b.remaining > 0) {
          b.remaining--;
          if (b.remaining === 0)
            events.push({ t: 'buildingFinished', buildingId: b.id, defId: b.defId, owner: pid });
        }
      }
      const income = economyOf(s, pid).manaIncome;
      if (income > 0) {
        s.mana[pid] = (s.mana[pid] ?? 0) + income;
        events.push({ t: 'income', player: pid, amount: income });
      }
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
