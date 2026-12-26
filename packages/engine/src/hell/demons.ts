import { type Hex, hexDistance, hexEquals, hexesInRange, hexKey, hexNeighbors } from '../hex.ts';
import { nextFloat, nextInt, type RngState } from '../rng.ts';
import { reflect } from './map.ts';
import {
  edgeHexes,
  heatAt,
  hexAttraction,
  huskAt,
  inMap,
  isDemonWalkable,
  isGateOpen,
  isOccupied,
  reachHexes,
  unitAttraction,
  walkablePaths,
  wellAt,
} from './query.ts';
import type { Demon, HellEvent, HellState, HellUnit, Larva } from './types.ts';

export type DemonIntent = {
  demonId: string;
  /** Where it's heading: a sensed hex, its lair (returning), or its exit (wanderer). Null when drifting. */
  target: Hex | null;
  /** Hexes it will step through this phase, excluding its start. */
  path: Hex[];
  end: Hex;
  /** Hexes it can catch from after moving. */
  reach: Hex[];
  /** Several targets tied; hidden randomness picks. Shown as "?". */
  tie: boolean;
  /** Nothing sensed: random drift around the lair (only known after the phase runs). */
  drifting: boolean;
  /** Drawn from afar by a greedy harvest (a Delver on a deep well). */
  lured?: boolean;
};

/**
 * Is this demon held by Heat or Sin it already senses (so a far-off harvest won't draw it)? The
 * Sin on a greedy well itself doesn't count: that's the harvest it's answering.
 */
function distracted(s: HellState, demon: Demon, greedy: Set<string>): boolean {
  return hexesInRange(demon.hex, s.tuning.demon.sense).some(
    (h) =>
      inMap(s, h) &&
      !greedy.has(hexKey(h)) &&
      (!demon.lair || hexDistance(h, demon.lair) <= s.tuning.demon.huntRange) &&
      (heatAt(s, h) > 0 || (s.sin[hexKey(h)] ?? 0) > 0),
  );
}

/**
 * Greedy harvests and the demon each one draws: for every Delver on a well paying at least
 * greed.yield (and not Husked), the nearest free resident within greed.range that isn't distracted.
 * Deterministic: ties go to the lower demon id; harvests are taken in unit-id order.
 */
export function greedLures(s: HellState): Map<string, Hex> {
  const { yield: min, range } = s.tuning.greed;
  const lures = Object.values(s.units)
    .filter((u) => u.kind === 'delver' && (wellAt(s, u.hex)?.yield ?? 0) >= min && !huskAt(s, u.hex))
    .sort((a, b) => a.id.localeCompare(b.id));
  const greedy = new Set(lures.map((u) => hexKey(u.hex)));
  const free = s.demons.filter((d) => d.kind !== 'wanderer' && !distracted(s, d, greedy));
  const out = new Map<string, Hex>();
  for (const u of lures) {
    const pick = free
      .filter((d) => !out.has(d.id) && hexDistance(d.hex, u.hex) <= range)
      .sort((a, b) => hexDistance(a.hex, u.hex) - hexDistance(b.hex, u.hex) || a.id.localeCompare(b.id))[0];
    if (pick) out.set(pick.id, u.hex);
  }
  return out;
}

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
  const finish = (target: Hex | null, path: Hex[], tie: boolean, drifting: boolean): DemonIntent => {
    const end = path[path.length - 1] ?? demon.hex;
    return { demonId: demon.id, target, path, end, reach: reachHexes(s, end), tie, drifting };
  };

  if (demon.kind === 'wanderer' && demon.exit) {
    return finish(demon.exit, walkToward(s, demon, demon.exit, false), false, false);
  }

  // A greedy harvest draws it from afar, past its territory and leash.
  const lure = greedLures(s).get(demon.id);
  if (lure) {
    const end = finish(lure, walkToward(s, demon, lure, true), false, false);
    return { ...end, lured: true };
  }

  const sensed = hexesInRange(demon.hex, s.tuning.demon.sense)
    .filter((h) => inMap(s, h))
    .filter((h) => !demon.lair || hexDistance(h, demon.lair) <= s.tuning.demon.huntRange)
    .map((h) => ({ h, a: hexAttraction(s, h), d: hexDistance(h, demon.hex) }))
    .filter((c) => c.a > 0);

  if (sensed.length > 0) {
    const maxA = Math.max(...sensed.map((c) => c.a));
    const strongest = sensed.filter((c) => c.a === maxA);
    const minD = Math.min(...strongest.map((c) => c.d));
    const tied = strongest.filter((c) => c.d === minD);
    const chosen = rng ? tied[nextInt(rng, tied.length)] : tied[0];
    if (!chosen) throw new Error('unreachable: no target');
    return finish(chosen.h, walkToward(s, demon, chosen.h, true), tied.length > 1, false);
  }

  const lair = demon.lair;
  if (lair && hexDistance(demon.hex, lair) > s.tuning.demon.leash) {
    return finish(lair, walkToward(s, demon, lair, false), false, false);
  }
  if (!rng) return finish(null, [], false, true);
  // Drift: stay or step to a free neighbour that keeps it on its leash.
  const options: Hex[][] = [[]];
  for (const n of hexNeighbors(demon.hex)) {
    if (isDemonWalkable(s, n) && (!lair || hexDistance(n, lair) <= s.tuning.demon.leash)) options.push([n]);
  }
  return finish(null, options[nextInt(rng, options.length)] ?? [], false, true);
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
  const victims = Object.values(s.units)
    .filter((u) => intent.reach.some((h) => hexEquals(h, u.hex)))
    .sort((a, b) => unitAttraction(s, b) - unitAttraction(s, a) || a.id.localeCompare(b.id))
    .slice(0, s.tuning.demon.catchesPerPhase);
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
    if (!isGateOpen(g) || !intent.reach.some((h) => hexEquals(h, g.hex))) continue;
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
  const demonRange = s.tuning.demon.move * 2 + 1;
  for (const intent of intents) {
    if (!intent.reach.some((h) => hexEquals(h, u.hex))) continue;
    // Only the most attractive unit in reach is caught; others in reach get away (orange).
    const inReach = Object.values(s.units).filter((x) => intent.reach.some((h) => hexEquals(h, x.hex)));
    const top = inReach.sort(
      (a, b) => unitAttraction(s, b) - unitAttraction(s, a) || a.id.localeCompare(b.id),
    )[0];
    if (top?.id === u.id || intent.tie || intent.drifting) return 'red';
  }
  for (const larva of Object.values(s.larvae)) {
    const li = planLarva(s, larva);
    const end = li.path[li.path.length - 1] ?? larva.hex;
    if (li.targetUnitId === u.id && hexDistance(end, u.hex) <= 1) return 'red';
  }
  const near =
    s.demons.some((d) => hexDistance(d.hex, u.hex) <= demonRange) ||
    Object.values(s.larvae).some(
      (l) => hexDistance(l.hex, u.hex) <= s.tuning.larva.sense + s.tuning.larva.move,
    );
  return near ? 'orange' : 'safe';
}
