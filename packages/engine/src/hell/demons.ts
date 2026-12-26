import { type Hex, hexDistance, hexEquals, hexesInRange, hexKey, hexNeighbors } from '../hex.ts';
import { nextFloat, nextInt, type RngState } from '../rng.ts';
import { reflect } from './map.ts';
import {
  edgeHexes,
  attractionParts,
  type AttractionParts,
  hexAttraction,
  inMap,
  isDemonWalkable,
  isGateOpen,
  isOccupied,
  larvaAt,
  reachHexes,
  unitAt,
  unitAttraction,
  walkablePaths,
  wellAt,
} from './query.ts';
import type { Demon, HellEvent, HellState, HellUnit, Larva } from './types.ts';

export type DemonIntent = {
  demonId: string;
  /** Where it's heading: a sensed hex or its exit (wanderer); its own hex when striking. Null when drifting. */
  target: Hex | null;
  /** Hexes it will step through this phase, excluding its start (none when it strikes). */
  path: Hex[];
  end: Hex;
  /** Hexes it strikes this phase: next to it, and only when it doesn't move. */
  reach: Hex[];
  /** Hexes next to where it ends up: what it could strike the phase after. */
  next: Hex[];
  /** It strikes this phase instead of moving. */
  strike: boolean;
  /** Several targets tied; hidden randomness picks. Shown as "?". */
  tie: boolean;
  /** Nothing sensed: it wanders (only known after the phase runs). */
  drifting: boolean;
};

/** Units a demon would catch right where it stands: noticed ones (any, for a wanderer), most attractive first. */
function preyAround(s: HellState, demon: Demon): HellUnit[] {
  const around = reachHexes(s, demon.hex);
  return Object.values(s.units)
    .filter((u) => around.some((h) => hexEquals(h, u.hex)))
    .filter((u) => demon.kind === 'wanderer' || unitAttraction(s, u) > 0)
    .sort((a, b) => unitAttraction(s, b) - unitAttraction(s, a) || a.id.localeCompare(b.id));
}

const larvaeAround = (s: HellState, demon: Demon): Larva[] => {
  const around = reachHexes(s, demon.hex);
  return Object.values(s.larvae)
    .filter((l) => around.some((h) => hexEquals(h, l.hex)))
    .sort((a, b) => a.id.localeCompare(b.id));
};

/** One step from `from` toward `target`, strictly closer, first in fixed direction order. */
function stepToward(from: Hex, target: Hex, walkable: (h: Hex) => boolean): Hex | null {
  const d0 = hexDistance(from, target);
  let best: Hex | null = null;
  let bestD = d0;
  for (const n of hexNeighbors(from)) {
    if (!walkable(n)) continue;
    const d = hexDistance(n, target);
    if (d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

function walkToward(s: HellState, demon: Demon, target: Hex, stopAdjacent: boolean): Hex[] {
  const path: Hex[] = [];
  let cur = demon.hex;
  for (let i = 0; i < s.tuning.demon.move; i++) {
    if (stopAdjacent ? hexDistance(cur, target) <= 1 : hexEquals(cur, target)) break;
    const next = stepToward(cur, target, (h) => isDemonWalkable(s, h) || hexEquals(h, demon.hex));
    if (!next) break;
    path.push(next);
    cur = next;
  }
  return path;
}

/**
 * Decide what a demon does this phase. Pure apart from `rng`: without it (client preview), ties
 * are flagged and drifting is reported instead of resolved. With it (the engine), they are resolved.
 */
export function planDemon(s: HellState, demon: Demon, rng?: RngState): DemonIntent {
  const finish = (
    target: Hex | null,
    path: Hex[],
    tie: boolean,
    drifting: boolean,
    strike = false,
  ): DemonIntent => {
    const end = path[path.length - 1] ?? demon.hex;
    return {
      demonId: demon.id,
      target,
      path,
      end,
      reach: strike ? reachHexes(s, demon.hex) : [],
      next: reachHexes(s, end),
      strike,
      tie,
      drifting,
    };
  };

  // Move or strike, never both: something worth eating already next to it is caught this phase,
  // unless the demon only just walked up (then its prey gets a turn to react first).
  if (!demon.movedThisTurn) {
    const prey = preyAround(s, demon)[0];
    if (prey) return finish(prey.hex, [], false, false, true);
    const larva = larvaeAround(s, demon)[0];
    if (larva) return finish(larva.hex, [], false, false, true);
  }

  if (demon.kind === 'wanderer' && demon.exit) {
    return finish(demon.exit, walkToward(s, demon, demon.exit, false), false, false);
  }

  // Strong scents carry: each point of attraction above carryFrom reaches carryPerPoint further.
  const { sense } = s.tuning.demon;
  const carry = (a: number) => noticeRange(s, a) - sense;
  const sensed = hexesInRange(demon.hex, s.tuning.mapRadius * 2)
    .filter((h) => inMap(s, h))
    .map((h) => ({ h, a: homeWeighted(s, demon, h, hexAttraction(s, h)), d: hexDistance(h, demon.hex) }))
    .filter((c) => c.a > 0 && c.d <= sense + carry(c.a))
    // Heat or Sin with nothing to eat: once it has sniffed the hex up close, it loses interest.
    .filter((c) => c.d > 1 || !!unitAt(s, c.h) || !!larvaAt(s, c.h));

  if (sensed.length > 0) {
    const maxA = Math.max(...sensed.map((c) => c.a));
    const strongest = sensed.filter((c) => c.a === maxA);
    const minD = Math.min(...strongest.map((c) => c.d));
    const tied = strongest.filter((c) => c.d === minD);
    const chosen = rng ? tied[nextInt(rng, tied.length)] : tied[0];
    if (!chosen) throw new Error('unreachable: no target');
    return finish(chosen.h, walkToward(s, demon, chosen.h, true), tied.length > 1, false);
  }

  if (!rng) return finish(null, [], false, true);
  // Nothing sensed: wander. Stay, or step to a free neighbour. Gates repel an idle demon: it
  // only batters one when a hunt brings it there.
  const byGate = (h: Hex) => s.gates.some((g) => hexDistance(g.hex, h) <= 1);
  const options: Hex[][] = byGate(demon.hex) ? [] : [[]];
  for (const n of hexNeighbors(demon.hex)) if (isDemonWalkable(s, n) && !byGate(n)) options.push([n]);
  if (options.length === 0) options.push([]);
  // A gentle pull home: far from where it started, an idle demon usually drifts back that way.
  const start = demon.lair;
  const { homeFrom, homePull } = s.tuning.demon;
  if (start && hexDistance(demon.hex, start) > homeFrom && nextFloat(rng) < homePull) {
    const closer = options.filter((o) => o[0] && hexDistance(o[0], start) < hexDistance(demon.hex, start));
    if (closer.length > 0) return finish(null, closer[nextInt(rng, closer.length)] ?? [], false, true);
  }
  return finish(null, options[nextInt(rng, options.length)] ?? [], false, true);
}

/**
 * The gentle pull home: a target's pull, less `homeFade` for each hex it lies beyond `homeFrom`
 * of where the demon started (never below zero). A strong scent still draws it anywhere.
 */
export function homeWeighted(s: HellState, demon: Demon, h: Hex, pull: number): number {
  if (!demon.lair || demon.kind === 'wanderer' || pull <= 0) return pull;
  const { homeFrom, homeFade } = s.tuning.demon;
  return Math.max(0, pull - homeFade * Math.max(0, hexDistance(h, demon.lair) - homeFrom));
}

/** How far a demon notices an attraction of this strength (sense plus the carry of strong scents). */
export function noticeRange(s: HellState, attraction: number): number {
  return (
    s.tuning.demon.sense + Math.max(0, attraction - s.tuning.scent.carryFrom) * s.tuning.scent.carryPerPoint
  );
}

/** Why a demon does what it's about to do, in pieces the client can phrase (the demon tutor). */
export type DemonWhy =
  | { kind: 'wander' }
  | { kind: 'strike'; target: Hex; scent: AttractionParts }
  | {
      kind: 'hunt';
      target: Hex;
      scent: AttractionParts;
      /** How much the pull fades because the target is far from where the demon started. */
      homeFade: number;
      distance: number;
      reach: number;
      tie: boolean;
    }
  | { kind: 'drift' };

export function explainDemon(
  s: HellState,
  demon: Demon,
  intent: DemonIntent = planDemon(s, demon),
): DemonWhy {
  if (intent.strike && intent.target)
    return { kind: 'strike', target: intent.target, scent: attractionParts(s, intent.target) };
  if (demon.kind === 'wanderer' && demon.exit) return { kind: 'wander' };
  if (intent.drifting || !intent.target) return { kind: 'drift' };
  const scent = attractionParts(s, intent.target);
  const felt = homeWeighted(s, demon, intent.target, scent.total);
  return {
    kind: 'hunt',
    target: intent.target,
    scent,
    homeFade: Math.round((scent.total - felt) * 100) / 100,
    distance: hexDistance(demon.hex, intent.target),
    reach: noticeRange(s, felt),
    tie: intent.tie,
  };
}

export function planAllDemons(s: HellState): DemonIntent[] {
  return s.demons.map((d) => planDemon(s, d));
}

type LarvaIntent = { larvaId: string; targetUnitId: string | null; path: Hex[] };

/** Larvae hunt the most attractive unit within their sense, then bite if adjacent. Deterministic. */
export function planLarva(s: HellState, larva: Larva): LarvaIntent {
  const { sense, move } = s.tuning.larva;
  const prey = Object.values(s.units)
    .filter((u) => hexDistance(u.hex, larva.hex) <= sense)
    .sort(
      (a, b) =>
        unitAttraction(s, b) - unitAttraction(s, a) ||
        hexDistance(a.hex, larva.hex) - hexDistance(b.hex, larva.hex) ||
        a.id.localeCompare(b.id),
    )[0];
  if (!prey) return { larvaId: larva.id, targetUnitId: null, path: [] };
  if (hexDistance(prey.hex, larva.hex) <= 1) return { larvaId: larva.id, targetUnitId: prey.id, path: [] };
  const paths = walkablePaths(s, larva.hex, move);
  let best: Hex[] = [];
  let bestD = hexDistance(larva.hex, prey.hex);
  for (const path of paths.values()) {
    const end = path[path.length - 1];
    if (!end) continue;
    const d = hexDistance(end, prey.hex);
    if (d < bestD || (d === bestD && path.length < best.length)) {
      best = path;
      bestD = d;
    }
  }
  return { larvaId: larva.id, targetUnitId: prey.id, path: best };
}

export function addHeat(s: HellState, h: Hex, amount: number): void {
  if (!inMap(s, h) || amount === 0) return;
  const k = hexKey(h);
  const v = (s.heat[k] ?? 0) + amount;
  if (v > 0) s.heat[k] = v;
  else delete s.heat[k];
}

export function combatHeat(s: HellState, at: Hex): void {
  addHeat(s, at, s.tuning.heat.combatHex);
  for (const n of hexNeighbors(at)) addHeat(s, n, s.tuning.heat.combatAdjacent);
}

export function newId(s: HellState, prefix: string): string {
  return `${prefix}${s.nextId++}`;
}

function removeUnit(s: HellState, u: HellUnit) {
  delete s.units[u.id];
}

function demonFeeds(s: HellState, demon: Demon, intent: DemonIntent, events: HellEvent[]) {
  const victims = intent.strike ? preyAround(s, demon).slice(0, s.tuning.demon.catchesPerPhase) : [];
  // Nothing else to catch: a Larva next to it makes a meal.
  const larva = intent.strike && victims.length === 0 ? larvaeAround(s, demon)[0] : undefined;
  if (larva) {
    delete s.larvae[larva.id];
    events.push({ t: 'larvaDevoured', demonId: demon.id, larvaId: larva.id, hex: larva.hex });
  }
  for (const u of victims) {
    const owner = s.players[u.owner];
    removeUnit(s, u);
    if (wellAt(s, u.hex)) {
      const huskId = newId(s, 'h');
      s.husks[huskId] = { id: huskId, hex: u.hex, hp: s.tuning.husk.hp };
      if (owner) owner.stats.corrupted++;
      events.push({ t: 'corrupted', demonId: demon.id, unitId: u.id, huskId, hex: u.hex });
    } else {
      if (owner) owner.stats.devoured++;
      events.push({ t: 'devoured', demonId: demon.id, unitId: u.id, hex: u.hex });
    }
  }
  for (const g of s.gates) {
    // Battering is a strike too: only a demon that starts beside the gate and stays put.
    if (!isGateOpen(g) || intent.path.length > 0 || demon.movedThisTurn || hexDistance(demon.hex, g.hex) > 1)
      continue;
    g.seal--;
    events.push({ t: 'gateBattered', gateId: g.id, seal: g.seal });
    if (g.seal <= 0) {
      g.reopenTurn = s.turn + s.tuning.gate.reopenTurns;
      const owner = s.players[g.owner];
      if (owner) {
        owner.mana += s.tuning.gate.overrunBurst;
        owner.stats.burst += s.tuning.gate.overrunBurst;
        owner.stats.overruns++;
      }
      events.push({ t: 'gateOverrun', gateId: g.id, burst: s.tuning.gate.overrunBurst });
    }
  }
}

function larvaActs(s: HellState, larva: Larva, events: HellEvent[]) {
  const intent = planLarva(s, larva);
  if (intent.path.length > 0) {
    larva.hex = intent.path[intent.path.length - 1] ?? larva.hex;
    events.push({ t: 'larvaMoved', larvaId: larva.id, path: intent.path });
  }
  const prey = intent.targetUnitId ? s.units[intent.targetUnitId] : undefined;
  if (!prey || hexDistance(prey.hex, larva.hex) > 1) return;
  const damage = s.tuning.larva.attack;
  prey.hp -= damage;
  prey.bloodiedUntil = s.turn + s.tuning.heat.bloodiedTurns;
  combatHeat(s, prey.hex);
  const killed = prey.hp <= 0;
  if (killed) {
    removeUnit(s, prey);
    const owner = s.players[prey.owner];
    if (owner) owner.stats.killedByLarvae++;
  }
  events.push({ t: 'larvaAttacked', larvaId: larva.id, unitId: prey.id, damage, killed, hex: prey.hex });
}

function endOfPhase(s: HellState, events: HellEvent[]) {
  // Cleansing Delvers wash 1 extra Heat from the hex they stand on.
  for (const u of Object.values(s.units)) {
    if (u.kind === 'delver' && s.players[u.owner]?.traits?.cleansing) {
      const k = hexKey(u.hex);
      if (s.heat[k]) s.heat[k] = Math.max(0, s.heat[k]! - 1);
    }
  }
  for (const k of Object.keys(s.heat)) {
    const v = (s.heat[k] ?? 0) - s.tuning.heat.decayPerPhase;
    if (v > 0) s.heat[k] = v;
    else delete s.heat[k];
  }
  for (const husk of Object.values(s.husks)) addHeat(s, husk.hex, s.tuning.heat.huskEmission);

  const w = s.wanderer;
  if (w.crack) {
    if (!isOccupied(s, w.crack)) {
      const id = newId(s, 'w');
      s.demons.push({ id, kind: 'wanderer', hex: w.crack, lair: null, exit: reflect(w.crack) });
      events.push({ t: 'wandererArrived', demonId: id, hex: w.crack });
      w.crack = null;
      w.odds = s.tuning.wanderer.baseOdds;
      w.arrivals++;
    }
    return;
  }
  // One wanderer at a time: none stir (and the odds don't build) while one is still crossing.
  if (s.demons.some((d) => d.kind === 'wanderer')) return;
  if (nextFloat(s.rng) < w.odds) {
    const options = edgeHexes(s).filter(
      (h) => !isOccupied(s, h) && !s.gates.some((g) => hexDistance(g.hex, h) <= 1),
    );
    const crack = options[nextInt(s.rng, Math.max(1, options.length))];
    if (crack) {
      w.crack = crack;
      events.push({ t: 'riftCrack', hex: crack });
    }
  } else {
    w.odds += s.tuning.wanderer.oddsStep;
  }
}

/** One full demon phase: demons move and feed, larvae hunt, then Heat decays and wanderers stir. Mutates `s`. */
export function runDemonPhase(s: HellState, index: number, events: HellEvent[]): void {
  events.push({ t: 'demonPhase', index });
  for (const demon of [...s.demons]) {
    const intent = planDemon(s, demon, s.rng);
    if (intent.path.length > 0) {
      demon.hex = intent.end;
      demon.movedThisTurn = true;
      events.push({ t: 'demonMoved', demonId: demon.id, path: intent.path });
    }
    demonFeeds(s, demon, intent, events);
    if (demon.kind === 'wanderer') {
      // A wanderer boxed in (by other bodies or a jam) fades back out rather than staying forever.
      demon.stuck = intent.path.length > 0 ? 0 : (demon.stuck ?? 0) + 1;
      const atExit = demon.exit && hexEquals(demon.hex, demon.exit);
      if (atExit || demon.stuck >= s.tuning.wanderer.fadeAfter) {
        s.demons = s.demons.filter((d) => d.id !== demon.id);
        events.push({ t: 'wandererLeft', demonId: demon.id });
      }
    }
  }
  for (const larva of Object.values(s.larvae)) larvaActs(s, larva, events);
  endOfPhase(s, events);
}

export type Danger = 'red' | 'orange' | 'safe';

/**
 * Per-unit danger badge (docs/game-design.md §5):
 * red = caught or bitten in the next demon phase as currently predicted;
 * orange = could be reached in the phase after that; safe otherwise.
 */
export function unitDanger(s: HellState, unitId: string, intents: DemonIntent[] = planAllDemons(s)): Danger {
  const u = s.units[unitId];
  if (!u) return 'safe';
  for (const intent of intents) {
    if (!intent.strike || !intent.reach.some((h) => hexEquals(h, u.hex))) continue;
    // A striking demon catches the most attractive noticed unit next to it, one a phase, and
    // stays to strike again in a later phase of the same turn.
    const demon = s.demons.find((d) => d.id === intent.demonId);
    const meals = s.tuning.demon.catchesPerPhase * s.tuning.demonPhasesPerTurn;
    const rank = demon ? preyAround(s, demon).findIndex((x) => x.id === u.id) : -1;
    if (rank >= 0 && rank < meals) return 'red';
  }
  for (const larva of Object.values(s.larvae)) {
    const li = planLarva(s, larva);
    const end = li.path[li.path.length - 1] ?? larva.hex;
    if (li.targetUnitId === u.id && hexDistance(end, u.hex) <= 1) return 'red';
  }
  // Orange: next to where a demon ends up (it could strike the phase after), or near a Larva.
  const near =
    intents.some((i) => i.next.some((h) => hexEquals(h, u.hex))) ||
    Object.values(s.larvae).some(
      (l) => hexDistance(l.hex, u.hex) <= s.tuning.larva.sense + s.tuning.larva.move,
    );
  return near ? 'orange' : 'safe';
}
