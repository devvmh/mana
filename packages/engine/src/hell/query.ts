import { type Hex, hexDistance, hexEquals, hexesInRange, hexKey, hexNeighbors } from '../hex.ts';
import { ORIGIN } from './map.ts';
import type { Demon, Gate, HellCommand, HellState, HellUnit, Husk, Larva, UnitKind } from './types.ts';

export const inMap = (s: HellState, h: Hex): boolean => hexDistance(h, ORIGIN) <= s.map.radius;
export const gateAt = (s: HellState, h: Hex): Gate | undefined => s.gates.find((g) => hexEquals(g.hex, h));
export const wellAt = (s: HellState, h: Hex) => s.map.wells[hexKey(h)];
export const heatAt = (s: HellState, h: Hex): number => s.heat[hexKey(h)] ?? 0;

export const unitAt = (s: HellState, h: Hex): HellUnit | undefined =>
  Object.values(s.units).find((u) => hexEquals(u.hex, h));
export const huskAt = (s: HellState, h: Hex): Husk | undefined =>
  Object.values(s.husks).find((x) => hexEquals(x.hex, h));

/** Mana a player's Delvers will harvest at the start of their next turn (each on a clean well). */
export const wellIncome = (s: HellState, pid: string): number =>
  Object.values(s.units).reduce((sum, u) => {
    if (u.owner !== pid || u.kind !== 'delver' || huskAt(s, u.hex)) return sum;
    return sum + (wellAt(s, u.hex)?.yield ?? 0);
  }, 0);
export const larvaAt = (s: HellState, h: Hex): Larva | undefined =>
  Object.values(s.larvae).find((x) => hexEquals(x.hex, h));
export const demonAt = (s: HellState, h: Hex): Demon | undefined => s.demons.find((d) => hexEquals(d.hex, h));

/** Anything that physically fills a hex. */
export const isOccupied = (s: HellState, h: Hex): boolean =>
  !!(unitAt(s, h) || huskAt(s, h) || larvaAt(s, h) || demonAt(s, h));

/** Can a player unit or larva stand here? (Gates are walkable.) */
export const isWalkable = (s: HellState, h: Hex): boolean => inMap(s, h) && !isOccupied(s, h);

/** Demons don't step onto gates or other bodies. */
export const isDemonWalkable = (s: HellState, h: Hex): boolean =>
  inMap(s, h) && !gateAt(s, h) && !isOccupied(s, h);

export const isBloodied = (s: HellState, u: HellUnit): boolean => u.bloodiedUntil >= s.turn;

export const isGateOpen = (g: Gate): boolean => g.reopenTurn === null;

/** How strongly a unit draws demons: itself, plus Bloodied, plus the Heat it stands in. */
export function unitAttraction(s: HellState, u: HellUnit): number {
  const bloodied = isBloodied(s, u);
  // A Delver harvesting a clean well smells of it: the richer the well, the stronger.
  const well = u.kind === 'delver' && !huskAt(s, u.hex) ? wellAt(s, u.hex) : undefined;
  const harvest = well ? Math.max(0, well.yield - s.tuning.scent.harvestBelow) : 0;
  // Standing still (and not harvesting) leaves no scent of its own; Heat and blood still tell.
  const own = u.stirred || well ? 1 + harvest : 0;
  const base = own + (bloodied ? s.tuning.heat.bloodiedBonus : 0) + heatAt(s, u.hex);
  // Hellsworn (Cinder): demons barely notice them, until they're Bloodied. Then their burning
  // blood draws demons twice as hard as anyone else's.
  if (!s.players[u.owner]?.traits?.hellsworn) return base;
  return bloodied ? base * s.tuning.heat.hellswornBloodiedMult : Math.floor(base / 2);
}

/** A unit's move per turn, after faction traits (Light-footed Delvers). */
export function unitMove(s: HellState, u: Pick<HellUnit, 'owner' | 'kind'>): number {
  const override = u.kind === 'delver' ? s.players[u.owner]?.traits?.delverMove : null;
  return override ?? s.tuning.units[u.kind].move;
}

/** Hexes a Warden may target with an Offering. */
export function offeringHexes(s: HellState, u: HellUnit): Hex[] {
  if (u.kind !== 'warden' || !canAct(s, u) || !s.players[u.owner]?.traits?.offering) return [];
  return hexesInRange(u.hex, s.tuning.offering.range).filter((h) => inMap(s, h));
}

/** Husks a Tidecourt unit can cleanse (adjacent, unit can still act). */
export function cleanseTargets(s: HellState, u: HellUnit): Husk[] {
  if (!canAct(s, u) || u.hasAttacked || !s.players[u.owner]?.traits?.cleansing) return [];
  return Object.values(s.husks).filter((h) => hexDistance(h.hex, u.hex) <= 1);
}

/** Where a Gate-Shade can step this turn: an adjacent free hex, once per round, while open. */
export function gateMoves(s: HellState, g: Gate): Hex[] {
  if (!g.mobile || !isGateOpen(g) || g.movedTurn === s.turn || s.status !== 'playing') return [];
  if (g.owner !== s.activePlayer) return [];
  return hexNeighbors(g.hex).filter((h) => isWalkable(s, h) && !gateAt(s, h));
}

/** Attraction of a hex = Heat + (unit there ? 1 + Bloodied : 0). docs/game-design.md §6.2 */
/** What makes a hex attractive to demons, piece by piece (the demon tutor reads this). */
export type AttractionParts = { what: string; total: number; parts: { label: string; value: number }[] };

export function attractionParts(s: HellState, h: Hex): AttractionParts {
  const u = unitAt(s, h);
  const extras: { label: string; value: number }[] = [];
  const sin = sinScent(s, h);
  if (sin > 0) extras.push({ label: 'Sin on the well', value: sin });
  const larva = larvaAt(s, h);
  if (larva) extras.push({ label: 'a Larva', value: s.tuning.scent.larva });
  const done = (what: string, parts: { label: string; value: number }[]): AttractionParts => {
    const all = [...parts, ...extras];
    return { what, total: all.reduce((t, p) => t + p.value, 0), parts: all };
  };
  if (!u) {
    const heat = heatAt(s, h);
    return done(
      larva ? 'a Larva' : sin > 0 && heat === 0 ? 'a sinful well' : 'Heat',
      heat > 0 ? [{ label: 'Heat', value: heat }] : [],
    );
  }
  const well = u.kind === 'delver' && !huskAt(s, u.hex) ? wellAt(s, u.hex) : undefined;
  const parts: { label: string; value: number }[] =
    u.stirred || well ? [{ label: 'a unit on the move', value: 1 }] : [{ label: 'standing still', value: 0 }];
  if (well) parts[0]!.label = 'a unit';
  const harvest = well ? Math.max(0, well.yield - s.tuning.scent.harvestBelow) : 0;
  if (harvest > 0) parts.push({ label: `harvesting a ${well!.yield}-mana well`, value: harvest });
  if (isBloodied(s, u)) parts.push({ label: 'Bloodied', value: s.tuning.heat.bloodiedBonus });
  const heat = heatAt(s, u.hex);
  if (heat > 0) parts.push({ label: 'standing in Heat', value: heat });
  const total = unitAttraction(s, u);
  const sum = parts.reduce((t, p) => t + p.value, 0);
  if (total !== sum)
    parts.push({
      label: total > sum ? 'Hellsworn blood (doubled)' : 'Hellsworn (halved)',
      value: total - sum,
    });
  return done(u.kind === 'warden' ? 'a Warden' : 'a Delver', parts);
}

export function hexAttraction(s: HellState, h: Hex): number {
  const u = unitAt(s, h);
  return (
    (u ? unitAttraction(s, u) : heatAt(s, h)) + sinScent(s, h) + (larvaAt(s, h) ? s.tuning.scent.larva : 0)
  );
}

/** Sin smells a little: +1 for every `sinPer` Sin on a well. */
export function sinScent(s: HellState, h: Hex): number {
  return Math.floor((s.sin[hexKey(h)] ?? 0) / s.tuning.scent.sinPer);
}

export const reachHexes = (s: HellState, center: Hex): Hex[] =>
  [center, ...hexNeighbors(center)].filter((h) => inMap(s, h));

/** Shortest walkable paths from `from`, up to `maxSteps`. Keys are hex keys; paths exclude the start. */
export function walkablePaths(
  s: HellState,
  from: Hex,
  maxSteps: number,
  walkable: (h: Hex) => boolean = (h) => isWalkable(s, h),
): Map<string, Hex[]> {
  const out = new Map<string, Hex[]>();
  let frontier: { hex: Hex; path: Hex[] }[] = [{ hex: from, path: [] }];
  const seen = new Set([hexKey(from)]);
  for (let step = 0; step < maxSteps; step++) {
    const next: typeof frontier = [];
    for (const node of frontier) {
      for (const n of hexNeighbors(node.hex)) {
        const k = hexKey(n);
        if (seen.has(k) || !walkable(n)) continue;
        seen.add(k);
        const path = [...node.path, n];
        out.set(k, path);
        next.push({ hex: n, path });
      }
    }
    frontier = next;
  }
  return out;
}

export const canAct = (s: HellState, u: HellUnit): boolean =>
  u.spawnedTurn < s.turn && s.status === 'playing';

export function reachableForUnit(s: HellState, u: HellUnit): Map<string, Hex[]> {
  if (!canAct(s, u) || u.movesLeft <= 0) return new Map();
  return walkablePaths(s, u.hex, u.movesLeft);
}

/** Adjacent things a unit may strike: Larvae, Husks, and enemy players' units. */
export function attackTargets(s: HellState, u: HellUnit): (Husk | Larva | HellUnit)[] {
  const stats = s.tuning.units[u.kind];
  if (!canAct(s, u) || u.hasAttacked || stats.attack <= 0) return [];
  const enemies = Object.values(s.units).filter((o) => o.owner !== u.owner);
  return [...Object.values(s.larvae), ...Object.values(s.husks), ...enemies].filter(
    (t) => hexDistance(t.hex, u.hex) === 1,
  );
}

export function playerUnits(s: HellState, playerId: string): HellUnit[] {
  return Object.values(s.units).filter((u) => u.owner === playerId);
}

export function openGates(s: HellState, playerId: string): Gate[] {
  return s.gates.filter((g) => g.owner === playerId && isGateOpen(g));
}

export function unitCap(s: HellState, playerId: string): number {
  return openGates(s, playerId).length * s.tuning.unitCapPerGate;
}

/** Hexes where the active player may spawn: an open gate of theirs or a hex next to it, if free. */
export function spawnHexes(s: HellState, playerId: string = s.activePlayer): Hex[] {
  const out: Hex[] = [];
  const seen = new Set<string>();
  for (const g of openGates(s, playerId)) {
    for (const h of reachHexes(s, g.hex)) {
      const k = hexKey(h);
      if (!seen.has(k) && isWalkable(s, h)) {
        seen.add(k);
        out.push(h);
      }
    }
  }
  return out;
}

export function canSpawn(s: HellState, kind: UnitKind, playerId: string = s.activePlayer): boolean {
  const p = s.players[playerId];
  return (
    !!p &&
    s.status === 'playing' &&
    p.food >= s.tuning.units[kind].food &&
    playerUnits(s, playerId).length < unitCap(s, playerId) &&
    spawnHexes(s, playerId).length > 0
  );
}

/** Every legal command for the active player. Used by bots, fuzz tests and the simulator. */
export function legalCommands(s: HellState): HellCommand[] {
  if (s.status !== 'playing') return [];
  const out: HellCommand[] = [];
  for (const kind of ['delver', 'warden'] as const) {
    if (canSpawn(s, kind)) for (const hex of spawnHexes(s)) out.push({ type: 'spawn', kind, hex });
  }
  for (const u of playerUnits(s, s.activePlayer)) {
    for (const path of reachableForUnit(s, u).values()) {
      const to = path[path.length - 1];
      if (to) out.push({ type: 'move', unitId: u.id, to });
    }
    for (const t of attackTargets(s, u)) out.push({ type: 'attack', unitId: u.id, targetId: t.id });
  }
  out.push({ type: 'endTurn' });
  return out;
}

export function edgeHexes(s: HellState): Hex[] {
  return hexesInRange(ORIGIN, s.map.radius).filter((h) => hexDistance(h, ORIGIN) === s.map.radius);
}

/** Gates a player holds (open or not): each adds to their Food ration and cap in a match. */
const gatesHeld = (s: HellState, pid: string): number => s.gates.filter((g) => g.owner === pid).length;

/** Food a player gains each turn: the base ration, per gate held, plus Granaries. */
export function foodRation(s: HellState, pid: string): number {
  const p = s.players[pid];
  return (
    s.tuning.food.ration + (s.tuning.food.perGate?.ration ?? 0) * gatesHeld(s, pid) + (p?.foodBonus ?? 0)
  );
}

/** Most Food a player can hold from rations: the flat cap, per gate held, plus Granaries. */
export function foodCap(s: HellState, pid: string): number {
  const p = s.players[pid];
  return s.tuning.food.cap + (s.tuning.food.perGate?.cap ?? 0) * gatesHeld(s, pid) + (p?.foodCapBonus ?? 0);
}
