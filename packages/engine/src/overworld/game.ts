import { seedRng } from '../rng.ts';
import { dist, roundVec } from './geometry.ts';
import { RIVER_CROSSING } from './maps.ts';
import { type CostField, costField, findPath, type MoveQuery, type PathResult } from './nav.ts';
import {
  DAMAGE_TABLE,
  FORTIFY_FACTOR,
  GENERIC_ROSTER,
  RETALIATION_FACTOR,
  SKIRMISH_ARMY,
  SPLASH_FACTOR,
  SPLASH_RADIUS,
} from './roster.ts';
import type { OwApplyResult, OwCommand, OwEvent, OwMap, OwState, OwUnit, UnitDef, Vec } from './types.ts';

export const unitDef = (u: OwUnit): UnitDef => {
  const d = GENERIC_ROSTER[u.defId];
  if (!d) throw new Error(`unknown unit def ${u.defId}`);
  return d;
};

export function newSkirmish(opts: { seed: string; map?: OwMap; players?: string[] }): OwState {
  const map = opts.map ?? RIVER_CROSSING;
  const playerOrder = opts.players ?? ['p1', 'p2'];
  const s: OwState = {
    version: 0,
    seed: opts.seed,
    rng: seedRng(opts.seed),
    map,
    turn: 1,
    status: 'playing',
    winner: null,
    playerOrder,
    activePlayer: playerOrder[0] ?? 'p1',
    units: {},
    nextId: 1,
  };
  playerOrder.forEach((owner, seat) => {
    const start = map.starts[seat];
    if (!start) return;
    const facing = start.x < map.width / 2 ? 1 : -1;
    for (const slot of SKIRMISH_ARMY) {
      const d = GENERIC_ROSTER[slot.defId]!;
      const id = `o${s.nextId++}`;
      s.units[id] = {
        id,
        owner,
        defId: d.id,
        pos: roundVec({ x: start.x + slot.dx * facing, y: start.y + slot.dy * facing }),
        hp: d.hp,
        movesLeft: d.move,
        hasAttacked: false,
        movedThisTurn: false,
        fortified: false,
      };
    }
  });
  return s;
}

export const cloneOwState = (s: OwState): OwState => JSON.parse(JSON.stringify(s)) as OwState;

/** Movement query for a unit: enemies block; friends can be passed but not stopped on. */
export function moveQuery(s: OwState, u: OwUnit, budget = u.movesLeft): MoveQuery {
  const d = unitDef(u);
  const others = Object.values(s.units).filter((o) => o.id !== u.id);
  const body = (o: OwUnit) => ({ pos: o.pos, r: unitDef(o).radius });
  // Fliers and ground units share no space: air passes over everything and only avoids other fliers at rest.
  const sameLayer = others.filter((o) => unitDef(o).air === d.air);
  return {
    from: u.pos,
    radius: d.radius,
    air: d.air,
    budget,
    blockers: d.air ? [] : sameLayer.filter((o) => o.owner !== u.owner).map(body),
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

/** Edge-to-edge distance between two units. */
export const gap = (a: OwUnit, b: OwUnit): number =>
  dist(a.pos, b.pos) - unitDef(a).radius - unitDef(b).radius;

export const canHit = (attacker: UnitDef, target: UnitDef): boolean =>
  DAMAGE_TABLE[attacker.attackType][target.armor] > 0;

export function inRange(a: OwUnit, b: OwUnit): boolean {
  return gap(a, b) <= unitDef(a).range + 0.01;
}

/** Damage `a` deals to `b`, before any retaliation. Deterministic. */
export function damage(a: OwUnit, b: OwUnit, factor = 1): number {
  const da = unitDef(a);
  const db = unitDef(b);
  const mult = DAMAGE_TABLE[da.attackType][db.armor];
  if (mult <= 0) return 0;
  const fort = b.fortified && db.keywords.includes('fortify') ? FORTIFY_FACTOR : 1;
  return Math.max(1, Math.round(da.attack * mult * fort * factor));
}

export type AttackPreview = {
  damage: number;
  kills: boolean;
  retaliation: number;
  attackerDies: boolean;
  splash: number;
};

export function previewAttack(s: OwState, a: OwUnit, b: OwUnit): AttackPreview {
  const dmg = damage(a, b);
  const kills = dmg >= b.hp;
  const db = unitDef(b);
  const canRetaliate =
    !kills && !db.keywords.includes('stiff') && canHit(db, unitDef(a)) && gap(a, b) <= db.range + 0.01;
  const ret = canRetaliate ? damage(b, a, RETALIATION_FACTOR) : 0;
  const splash = unitDef(a).keywords.includes('splash') ? splashTargets(s, a, b).length : 0;
  return { damage: dmg, kills, retaliation: ret, attackerDies: ret >= a.hp, splash };
}

function splashTargets(s: OwState, a: OwUnit, target: OwUnit): OwUnit[] {
  return Object.values(s.units).filter(
    (o) =>
      o.id !== target.id &&
      o.owner !== a.owner &&
      canHit(unitDef(a), unitDef(o)) &&
      dist(o.pos, target.pos) - unitDef(o).radius <= SPLASH_RADIUS,
  );
}

export function attackableTargets(s: OwState, u: OwUnit): OwUnit[] {
  if (!canActOw(s, u) || u.hasAttacked) return [];
  const d = unitDef(u);
  return Object.values(s.units).filter((o) => o.owner !== u.owner && canHit(d, unitDef(o)) && inRange(u, o));
}

function kill(s: OwState, u: OwUnit, events: OwEvent[]) {
  delete s.units[u.id];
  if (unitDef(u).sovereign && s.status === 'playing') {
    const winner = s.playerOrder.find((p) => p !== u.owner) ?? null;
    s.status = 'ended';
    s.winner = winner;
    if (winner) events.push({ t: 'gameEnded', winner });
  }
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
      const b = s.units[cmd.targetId];
      if (!a || a.owner !== s.activePlayer) return fail('not your unit');
      if (!b || b.owner === a.owner) return fail('no such enemy');
      if (a.hasAttacked) return fail('already attacked this turn');
      if (!attackableTargets(s, a).some((t) => t.id === b.id)) return fail('target out of range');
      const p = previewAttack(s, a, b);
      const splashed = unitDef(a).keywords.includes('splash') ? splashTargets(s, a, b) : [];
      b.hp -= p.damage;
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
        killed: b.hp <= 0,
        retaliation: p.retaliation,
        attackerKilled: a.hp <= 0,
      });
      for (const o of splashed) {
        const dmg = damage(a, o, SPLASH_FACTOR);
        o.hp -= dmg;
        events.push({ t: 'splashed', unitId: o.id, damage: dmg, killed: o.hp <= 0 });
        if (o.hp <= 0) kill(s, o, events);
      }
      if (b.hp <= 0) kill(s, b, events);
      if (a.hp <= 0) kill(s, a, events);
      break;
    }
    case 'endTurn': {
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer) continue;
        u.fortified = !u.movedThisTurn;
      }
      const idx = s.playerOrder.indexOf(s.activePlayer);
      const next = (idx + 1) % s.playerOrder.length;
      s.activePlayer = s.playerOrder[next] ?? s.activePlayer;
      if (next === 0) s.turn++;
      for (const u of Object.values(s.units)) {
        if (u.owner !== s.activePlayer) continue;
        u.movesLeft = unitDef(u).move;
        u.hasAttacked = false;
        u.movedThisTurn = false;
      }
      events.push({ t: 'turnStarted', turn: s.turn, player: s.activePlayer });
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
    .filter((u) => u.owner !== viewer)
    .map((u) => {
      const d = unitDef(u);
      return { pos: u.pos, r: d.move + d.range + d.radius };
    });
}
