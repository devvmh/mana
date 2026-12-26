import { type Hex, hexDistance, hexEquals, hexKey, hexNeighbors } from '../hex.ts';
import { seedRng } from '../rng.ts';
import { combatHeat, newId, runDemonPhase } from './demons.ts';
import { generateHellMap } from './map.ts';
import {
  attackTargets,
  canAct,
  canSpawn,
  gateMoves,
  isGateOpen,
  isOccupied,
  isWalkable,
  reachableForUnit,
  spawnHexes,
  wellAt,
  huskAt,
  cleanseTargets,
  offeringHexes,
  unitMove,
  foodCap,
  foodRation,
} from './query.ts';
import { type DeepPartial, type HellTuning, resolveTuning } from './tuning.ts';
import {
  type ApplyResult,
  type Gate,
  type HellCommand,
  type HellEvent,
  type HellPlayer,
  type HellState,
  type HellTraits,
  NO_TRAITS,
} from './types.ts';

export type NewHellGameOptions = {
  seed: string;
  players?: string[];
  maxTurns?: number;
  tuning?: DeepPartial<HellTuning>;
  /** Faction twists per player. */
  traits?: Record<string, Partial<HellTraits>>;
};

const emptyStats = (): HellPlayer['stats'] => ({
  harvested: 0,
  burst: 0,
  devoured: 0,
  corrupted: 0,
  killedByLarvae: 0,
  larvaeKilled: 0,
  husksCleared: 0,
  overruns: 0,
  spawned: 0,
  unitsKilled: 0,
});

export function newHellGame(opts: NewHellGameOptions): HellState {
  const tuning = resolveTuning(opts.tuning);
  const rng = seedRng(opts.seed);
  const map = generateHellMap(rng, tuning);
  const playerOrder = opts.players ?? ['p1'];
  if (playerOrder.length < 1 || playerOrder.length > map.gateHexes.length) {
    throw new Error(`Hell maps support 1–${map.gateHexes.length} players`);
  }
  const s: HellState = {
    version: 0,
    seed: opts.seed,
    rng,
    tuning,
    map,
    turn: 1,
    maxTurns: opts.maxTurns ?? 15,
    status: 'playing',
    playerOrder,
    activePlayer: playerOrder[0] ?? 'p1',
    players: Object.fromEntries(
      playerOrder.map((id) => [
        id,
        {
          id,
          food: tuning.food.start,
          mana: 0,
          foodBonus: 0,
          traits: { ...NO_TRAITS, ...opts.traits?.[id] },
          stats: emptyStats(),
        },
      ]),
    ),
    units: {},
    husks: {},
    larvae: {},
    demons: [],
    gates: [],
    heat: {},
    sin: {},
    wanderer: { odds: tuning.wanderer.baseOdds, crack: null, arrivals: 0 },
    nextId: 1,
  };
  playerOrder.forEach((owner, i) => {
    const hex = map.gateHexes[i];
    if (hex) s.gates.push(makeGate(s, owner, hex, !!opts.traits?.[owner]?.wanderingGate));
  });
  for (const lair of map.lairs) {
    s.demons.push({ id: newId(s, 'd'), kind: 'resident', hex: lair, lair, exit: null });
  }
  return s;
}

/** Start-of-turn upkeep for the active player: gates, income, Sin, Food, unit refresh. */
function startTurn(s: HellState, events: HellEvent[]) {
  const pid = s.activePlayer;
  const p = s.players[pid];
  if (!p) return;
  events.push({ t: 'turnStarted', turn: s.turn });

  for (const g of s.gates) {
    if (g.owner !== pid) continue;
    if (!isGateOpen(g) && g.reopenTurn !== null && s.turn >= g.reopenTurn) {
      g.reopenTurn = null;
      g.seal = s.tuning.gate.seal;
      // A Gate-Shade reforms at home, if nothing is standing there.
      if (g.mobile && g.home && !isOccupied(s, g.home)) g.hex = g.home;
      events.push({ t: 'gateReopened', gateId: g.id });
    } else if (isGateOpen(g) && !s.demons.some((d) => hexDistance(d.hex, g.hex) <= 1)) {
      g.seal = Math.min(s.tuning.gate.seal, g.seal + 1);
    }
  }

  // Income: each of your Delvers standing on a clean well. Harvesting builds Sin; full Sin hatches a Larva.
  const harvestedWells = new Set<string>();
  for (const u of Object.values(s.units)) {
    if (u.owner !== pid || u.kind !== 'delver') continue;
    const well = wellAt(s, u.hex);
    if (!well || huskAt(s, u.hex)) continue;
    p.mana += well.yield;
    p.stats.harvested += well.yield;
    events.push({ t: 'harvested', unitId: u.id, hex: u.hex, amount: well.yield });
    const k = hexKey(u.hex);
    harvestedWells.add(k);
    // Cleansing Delvers (Tidecourt) add no Sin, and wash 1 away each turn: they never hatch Larvae.
    if (p.traits?.cleansing) {
      const left = (s.sin[k] ?? 0) - 1;
      if (left > 0) s.sin[k] = left;
      else delete s.sin[k];
    } else s.sin[k] = (s.sin[k] ?? 0) + well.yield;
    if ((s.sin[k] ?? 0) >= s.tuning.sin.threshold) {
      const spot = hexNeighbors(u.hex).find((h) => isWalkable(s, h));
      if (spot) {
        const larvaId = newId(s, 'l');
        s.larvae[larvaId] = { id: larvaId, hex: spot, hp: s.tuning.larva.hp };
        events.push({ t: 'larvaHatched', larvaId, hex: spot });
        delete s.sin[k];
      }
    }
  }
  for (const k of Object.keys(s.sin)) {
    if (harvestedWells.has(k)) continue;
    const v = (s.sin[k] ?? 0) - s.tuning.sin.drainPerTurn;
    if (v > 0) s.sin[k] = v;
    else delete s.sin[k];
  }

  const ration = foodRation(s, pid);
  const cap = foodCap(s, pid);
  if (ration > 0) p.food = Math.max(p.food, Math.min(cap, p.food + ration));
  for (const r of s.tuning.food.resupply ?? []) {
    if (r.turn === s.turn) {
      p.food += r.amount;
      events.push({ t: 'resupplied', player: pid, amount: r.amount });
    }
  }
  for (const u of Object.values(s.units)) {
    if (u.owner !== pid) continue;
    u.movesLeft = unitMove(s, u);
    u.hasAttacked = false;
    u.stirred = false;
  }
}

function endTurn(s: HellState, events: HellEvent[]) {
  const phases = s.tuning.demonPhasesPerTurn;
  // A demon that walked up to something last turn may strike now; this turn's moves start afresh.
  for (const d of s.demons) delete d.movedThisTurn;
  for (let i = 0; i < phases; i++) runDemonPhase(s, i + 1, events);

  const idx = s.playerOrder.indexOf(s.activePlayer);
  const nextIdx = (idx + 1) % s.playerOrder.length;
  s.activePlayer = s.playerOrder[nextIdx] ?? s.activePlayer;
  if (nextIdx === 0) s.turn++;
  if (s.turn > s.maxTurns) {
    s.turn = s.maxTurns;
    s.status = 'ended';
    const score = Math.max(...Object.values(s.players).map((p) => p.mana));
    events.push({ t: 'gameEnded', score });
    return;
  }
  startTurn(s, events);
}

const fail = (error: string): ApplyResult => ({ ok: false, error });

/** Open an extra Hellgate for a player (a Rift Anchor). No-op if they already have a gate there. */
function makeGate(s: HellState, owner: string, hex: Hex, mobile: boolean): Gate {
  const g: Gate = { id: newId(s, 'g'), owner, hex, seal: s.tuning.gate.seal, reopenTurn: null };
  if (mobile) Object.assign(g, { mobile: true, home: hex, movedTurn: 0 });
  return g;
}

/** Where a gate belongs: Gate-Shades wander, so they're identified by their home hex. */
const gateHome = (g: Gate): Hex => g.home ?? g.hex;

export function addGate(s: HellState, owner: string, at: Hex): void {
  if (s.gates.some((g) => hexEquals(gateHome(g), at) || hexEquals(g.hex, at))) return;
  s.gates.push(makeGate(s, owner, at, !!s.players[owner]?.traits?.wanderingGate));
}

/** Close a player's gate (its Rift Anchor fell, or the Rite was broken). Units already in Hell stay. */
export function removeGate(s: HellState, owner: string, at: Hex): void {
  s.gates = s.gates.filter((g) => !(g.owner === owner && hexEquals(gateHome(g), at)));
}

/** Deep copy. HellState is plain JSON by design (no classes, Maps or undefined values). */
export const cloneHellState = (s: HellState): HellState => JSON.parse(JSON.stringify(s)) as HellState;

/**
 * Apply one command for the active player. Validates everything (clients are untrusted).
 * By default the input state is not modified; pass `inPlace` in the simulator for speed.
 */
export function applyHellCommand(
  input: HellState,
  cmd: HellCommand,
  opts: { inPlace?: boolean } = {},
): ApplyResult {
  if (input.status !== 'playing') return fail('game over');
  const s = opts.inPlace ? input : cloneHellState(input);
  const events: HellEvent[] = [];
  const pid = s.activePlayer;
  const p = s.players[pid];
  if (!p) return fail('no active player');

  switch (cmd.type) {
    case 'spawn': {
      const stats = s.tuning.units[cmd.kind];
      if (!stats) return fail('unknown unit');
      if (!canSpawn(s, cmd.kind)) return fail('cannot spawn: food, unit cap or no open gate space');
      if (!spawnHexes(s).some((h) => hexEquals(h, cmd.hex))) return fail('not a free hex at your gate');
      const unitId = newId(s, 'u');
      s.units[unitId] = {
        id: unitId,
        owner: pid,
        kind: cmd.kind,
        hex: cmd.hex,
        hp: stats.hp,
        movesLeft: unitMove(s, { owner: pid, kind: cmd.kind }),
        hasAttacked: false,
        spawnedTurn: s.turn,
        bloodiedUntil: 0,
        stirred: true,
      };
      p.food -= stats.food;
      p.stats.spawned++;
      events.push({ t: 'spawned', unitId, kind: cmd.kind, hex: cmd.hex });
      break;
    }
    case 'move': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== pid) return fail('not your unit');
      if (!canAct(s, u)) return fail('units cannot act on the turn they spawn');
      const path = reachableForUnit(s, u).get(hexKey(cmd.to));
      if (!path) return fail('hex not reachable');
      u.hex = cmd.to;
      u.movesLeft -= path.length;
      u.stirred = true;
      events.push({ t: 'moved', unitId: u.id, path });
      break;
    }
    case 'attack': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== pid) return fail('not your unit');
      const target = attackTargets(s, u).find((t) => t.id === cmd.targetId);
      if (!target) return fail('no valid target');
      const damage = s.tuning.units[u.kind].attack;
      target.hp -= damage;
      u.hasAttacked = true;
      u.movesLeft = 0;
      u.stirred = true;
      u.bloodiedUntil = s.turn + s.tuning.heat.bloodiedTurns;
      combatHeat(s, target.hex);
      const killed = target.hp <= 0;
      if (killed) {
        if (s.units[target.id]) {
          delete s.units[target.id];
          p.stats.unitsKilled++;
        } else if (s.larvae[target.id]) {
          delete s.larvae[target.id];
          p.stats.larvaeKilled++;
        } else {
          delete s.husks[target.id];
          p.stats.husksCleared++;
        }
      }
      events.push({ t: 'attacked', attackerId: u.id, targetId: target.id, damage, killed });
      break;
    }
    case 'offering': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== pid) return fail('not your unit');
      if (!offeringHexes(s, u).some((h) => hexEquals(h, cmd.hex))) return fail('no Offering there');
      delete s.units[u.id];
      const k = hexKey(cmd.hex);
      s.heat[k] = (s.heat[k] ?? 0) + s.tuning.offering.heat;
      events.push({ t: 'offering', unitId: u.id, hex: cmd.hex, heat: s.tuning.offering.heat });
      break;
    }
    case 'cleanse': {
      const u = s.units[cmd.unitId];
      if (!u || u.owner !== pid) return fail('not your unit');
      const husk = cleanseTargets(s, u).find((h) => h.id === cmd.huskId);
      if (!husk) return fail('nothing to cleanse there');
      delete s.husks[husk.id];
      p.stats.husksCleared++;
      u.hasAttacked = true;
      u.movesLeft = 0;
      u.stirred = true;
      events.push({ t: 'cleansed', unitId: u.id, huskId: husk.id, hex: husk.hex });
      break;
    }
    case 'moveGate': {
      const g = s.gates.find((x) => x.id === cmd.gateId);
      if (!g || g.owner !== pid) return fail('not your gate');
      if (!gateMoves(s, g).some((h) => hexEquals(h, cmd.to))) return fail('the gate cannot move there');
      const from = g.hex;
      g.hex = cmd.to;
      g.movedTurn = s.turn;
      events.push({ t: 'gateMoved', gateId: g.id, from, to: cmd.to });
      break;
    }
    case 'endTurn':
      endTurn(s, events);
      break;
    default:
      return fail('unknown command');
  }
  s.version++;
  return { ok: true, state: s, events };
}

/** Score for solo play: total mana gathered (harvest + overrun bursts). */
export const hellScore = (s: HellState, playerId = s.playerOrder[0] ?? 'p1'): number =>
  s.players[playerId]?.mana ?? 0;
