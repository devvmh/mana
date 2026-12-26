import { addGate, applyHellCommand, cloneHellState, newHellGame, removeGate } from '../hell/game.ts';
import type { DeepPartial, HellTuning } from '../hell/tuning.ts';
import type { HellCommand, HellEvent, HellState } from '../hell/types.ts';
import { applyOwCommand, cloneOwState, economyOf, newMatchOverworld, runOrders } from '../overworld/game.ts';
import type { OwCommand, OwEvent, OwMap, OwState } from '../overworld/types.ts';
import { factionOf } from '../factions/index.ts';

/**
 * A full match (docs/game-design.md §5): each player's turn is income → Overworld → Hell,
 * and the demons act after every player turn (A D B D). The Overworld holds the treasury;
 * mana gathered in Hell is moved into it as it is earned.
 */
export type MatchPhase = 'overworld' | 'hell';

export type MatchState = {
  version: number;
  seed: string;
  phase: MatchPhase;
  status: 'playing' | 'ended';
  winner: string | null;
  ow: OwState;
  hell: HellState;
  /** Total mana each player has earned (Hell harvest, bursts and rift income). */
  earned: Record<string, number>;
  /** Per player, after each of their turns: `earned` so far (for the simulator's snowball index). */
  history: Record<string, number[]>;
};

export type MatchCommand =
  | { type: 'ow'; cmd: Exclude<OwCommand, { type: 'endTurn' }> }
  | { type: 'enterHell' }
  | { type: 'hell'; cmd: Exclude<HellCommand, { type: 'endTurn' }> }
  | { type: 'endTurn' };

export type MatchApplyResult =
  | { ok: true; state: MatchState; owEvents: OwEvent[]; hellEvents: HellEvent[] }
  | { ok: false; error: string };

export type NewMatchOptions = {
  seed: string;
  players?: string[];
  map?: OwMap;
  hellTuning?: DeepPartial<HellTuning>;
  /** Faction per player (default: the generic mirror roster). */
  factions?: Record<string, string>;
};

/** Match defaults for Hell: one demon phase after each player's turn, and no turn limit. */
export const MATCH_HELL_TUNING: DeepPartial<HellTuning> = {
  demonPhasesPerTurn: 1,
  // Matches run on a thin, steady ration (2 to start, +1 a turn) that Granaries add to. Unspent
  // Food carries over up to 8 (Granaries add +2 each).
  food: { start: 2, ration: 1, cap: 8, resupply: [] },
};
export const MATCH_MAX_TURNS = 10_000;

export function newMatch(opts: NewMatchOptions): MatchState {
  const players = opts.players ?? ['p1', 'p2'];
  const ow = newMatchOverworld({
    seed: opts.seed,
    players,
    ...(opts.map ? { map: opts.map } : {}),
    ...(opts.factions ? { factions: opts.factions } : {}),
  });
  const hell = newHellGame({
    seed: `${opts.seed}/hell`,
    players,
    maxTurns: MATCH_MAX_TURNS,
    tuning: { ...MATCH_HELL_TUNING, ...opts.hellTuning },
    traits: Object.fromEntries(players.map((p) => [p, factionOf(ow.factions[p]).hell])),
  });
  return {
    version: 0,
    seed: opts.seed,
    phase: 'overworld',
    status: 'playing',
    winner: null,
    ow,
    hell,
    earned: Object.fromEntries(players.map((p) => [p, 0])),
    history: Object.fromEntries(players.map((p) => [p, [0]])),
  };
}

export const cloneMatch = (s: MatchState): MatchState => ({
  ...s,
  ow: cloneOwState(s.ow),
  hell: cloneHellState(s.hell),
  earned: { ...s.earned },
  history: JSON.parse(JSON.stringify(s.history)) as MatchState['history'],
});

export const activePlayer = (s: MatchState): string => s.ow.activePlayer;

/** Make Hell reflect the Overworld: Granary Food, and Rift Anchor gates opening or closing. */
function syncHell(s: MatchState) {
  s.ow.playerOrder.forEach((pid, seat) => {
    const eco = economyOf(s.ow, pid);
    const hp = s.hell.players[pid];
    if (hp) {
      hp.foodBonus = eco.foodBonus;
      hp.foodCapBonus = eco.foodCap;
    }
    const at = s.hell.map.anchorHexes[seat];
    if (!at) return;
    if (eco.anchor) addGate(s.hell, pid, at);
    else removeGate(s.hell, pid, at);
  });
}

/** Move any newly gathered Hell mana into the Overworld treasury. */
function bankHellMana(s: MatchState, before: Record<string, number>) {
  for (const [pid, p] of Object.entries(s.hell.players)) {
    const gained = p.mana - (before[pid] ?? 0);
    if (gained > 0) {
      s.ow.mana[pid] = (s.ow.mana[pid] ?? 0) + gained;
      s.earned[pid] = (s.earned[pid] ?? 0) + gained;
    }
  }
}

const hellManaSnapshot = (s: MatchState) =>
  Object.fromEntries(Object.values(s.hell.players).map((p) => [p.id, p.mana]));

function checkEnd(s: MatchState) {
  if (s.ow.status === 'ended') {
    s.status = 'ended';
    s.winner = s.ow.winner;
  }
}

const fail = (error: string): MatchApplyResult => ({ ok: false, error });

export function applyMatchCommand(
  input: MatchState,
  cmd: MatchCommand,
  opts: { inPlace?: boolean } = {},
): MatchApplyResult {
  if (input.status !== 'playing') return fail('game over');
  const s = opts.inPlace ? input : cloneMatch(input);
  let owEvents: OwEvent[] = [];
  let hellEvents: HellEvent[] = [];
  switch (cmd.type) {
    case 'ow': {
      if (s.phase !== 'overworld') return fail('it is the Hell phase');
      const r = applyOwCommand(s.ow, cmd.cmd, { inPlace: true });
      if (!r.ok) return r;
      owEvents = r.events;
      // Forage (Thornwild): Food for this turn's Hell phase, up to the cap.
      for (const e of r.events) {
        if (e.t !== 'foraged') continue;
        const hp = s.hell.players[e.player];
        if (hp) {
          const cap = s.hell.tuning.food.cap + (hp.foodCapBonus ?? 0);
          hp.food = Math.min(Math.max(cap, hp.food), hp.food + e.food);
        }
      }
      // Destroying a Rift Anchor (or breaking a Rite) closes its gate at once.
      syncHell(s);
      break;
    }
    case 'enterHell': {
      if (s.phase !== 'overworld') return fail('already in Hell');
      // The end of your Overworld phase: standing move orders walk on.
      const events: OwEvent[] = [];
      runOrders(s.ow, events);
      owEvents = events;
      s.ow.version++;
      s.phase = 'hell';
      break;
    }
    case 'hell': {
      if (s.phase !== 'hell') return fail('enter Hell first');
      const before = hellManaSnapshot(s);
      const r = applyHellCommand(s.hell, cmd.cmd, { inPlace: true });
      if (!r.ok) return r;
      hellEvents = r.events;
      bankHellMana(s, before);
      break;
    }
    case 'endTurn': {
      const pid = activePlayer(s);
      // 1. Overworld: fortify, hand over, and the next player's upkeep (construction, rift income).
      const ow = applyOwCommand(s.ow, { type: 'endTurn' }, { inPlace: true });
      if (!ow.ok) return ow;
      owEvents = ow.events;
      for (const e of ow.events)
        if (e.t === 'income') s.earned[e.player] = (s.earned[e.player] ?? 0) + e.amount;
      // 2. Hell picks up the Overworld's buildings before the next player's Hell upkeep.
      syncHell(s);
      // 3. Hell: the demon phase after this player's turn, then the next player's income and Food.
      const before = hellManaSnapshot(s);
      const hell = applyHellCommand(s.hell, { type: 'endTurn' }, { inPlace: true });
      if (!hell.ok) return hell;
      hellEvents = hell.events;
      bankHellMana(s, before);
      s.phase = 'overworld';
      s.history[pid]?.push(s.earned[pid] ?? 0);
      break;
    }
    default:
      return fail('unknown command');
  }
  checkEnd(s);
  s.version++;
  return { ok: true, state: s, owEvents, hellEvents };
}

/** The RNG state clients see. Real randomness never leaves the server (docs/tech-design.md §4.4). */
export const REDACTED_RNG: [number, number, number, number] = [0, 0, 0, 0];

/**
 * What one player may see of a match. Seeds and RNG state are stripped so nobody can predict
 * demon tie-breaks or wanderers. Fog of war would filter here too. Perfect information otherwise.
 */
export function viewForMatch(s: MatchState, _playerId: string | null): MatchState {
  return {
    ...s,
    seed: '',
    ow: { ...s.ow, seed: '', rng: [...REDACTED_RNG] },
    hell: { ...s.hell, seed: '', rng: [...REDACTED_RNG] },
  };
}

/** Rebuild a match from its seed and command log (replays, server reloads). Throws on an illegal command. */
export function replayMatch(opts: NewMatchOptions, commands: MatchCommand[]): MatchState {
  const s = newMatch(opts);
  for (const [i, cmd] of commands.entries()) {
    const r = applyMatchCommand(s, cmd, { inPlace: true });
    if (!r.ok) throw new Error(`replay failed at command ${i}: ${r.error}`);
  }
  return s;
}
