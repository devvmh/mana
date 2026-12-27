import { addGate, applyHellCommand, cloneHellState, newHellGame, removeGate } from '../hell/game.ts';
import { foodCap } from '../hell/query.ts';
import type { DeepPartial, HellTuning } from '../hell/tuning.ts';
import type { HellCommand, HellEvent, HellState } from '../hell/types.ts';
import { newId } from '../hell/demons.ts';
import { hexDistance, hexEquals } from '../hex.ts';
import {
  applyOwCommand,
  buildingDef,
  cloneOwState,
  economyOf,
  seenBy,
  newMatchOverworld,
  newBattleOverworld,
  runOrders,
  summonDemon,
} from '../overworld/game.ts';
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
  /** A battle (skirmish): Overworld only, so turns end without going to Hell. */
  battle?: boolean | undefined;
};

export type MatchCommand =
  | { type: 'ow'; cmd: Exclude<OwCommand, { type: 'endTurn' }> }
  | { type: 'enterHell' }
  | { type: 'hell'; cmd: Exclude<HellCommand, { type: 'endTurn' }> }
  | { type: 'endTurn' }
  /** Cinder's Pact of Embers: drag a demon near one of your gates up to your Rift Anchor. */
  | { type: 'pact' }
  /** Give up: the other side wins. Allowed out of turn (the server fills in who is resigning). */
  | { type: 'resign'; player: string };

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
  /** A battle (skirmish): ready-made armies, no Hell, no building. */
  battle?: boolean;
};

/** Match defaults for Hell: one demon phase after each player's turn, and no turn limit. */
export const MATCH_HELL_TUNING: DeepPartial<HellTuning> = {
  demonPhasesPerTurn: 1,
  // Matches run on a thin, steady ration that gates and Granaries add to. A flat cap of 3, then
  // each gate you hold (the main one, a Rift Anchor's, a Rite's Gate-Shade) adds +0.5 Food a turn
  // and +1 cap, as does each Granary (or Fishing Boat). One gate: 2 to start, +0.5 a turn, up to 4.
  food: { start: 2, ration: 0, cap: 3, resupply: [], perGate: { ration: 0.5, cap: 1 } },
};
export const MATCH_MAX_TURNS = 10_000;

export function newMatch(opts: NewMatchOptions): MatchState {
  const players = opts.players ?? ['p1', 'p2'];
  const ow = (opts.battle ? newBattleOverworld : newMatchOverworld)({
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
  const s: MatchState = {
    version: 0,
    seed: opts.seed,
    phase: 'overworld',
    status: 'playing',
    winner: null,
    ow,
    hell,
    earned: Object.fromEntries(players.map((p) => [p, 0])),
    history: Object.fromEntries(players.map((p) => [p, [0]])),
    ...(opts.battle ? { battle: true } : {}),
  };
  // Starting buildings and units that feed Hell count from the first turn.
  syncHell(s);
  return s;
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

/** Pact of Embers: its mana cost, and how many of your turns you command the demon. */
export const PACT_COST = 30;
export const PACT_TURNS = 3;
/** How close (in hexes) to one of your open gates a Hell demon must be to drag it up. */
export const PACT_REACH = 2;

/** Why this player can't perform the Pact of Embers now, or null if they can (and which demon). */
export function canPact(s: MatchState, pid: string): { demonId: string; anchorId: string } | string {
  if (!factionOf(s.ow.factions?.[pid]).pact) return 'only the Cinder Throne can make the Pact';
  if (s.phase !== 'overworld') return 'only in the Overworld phase';
  const anchor = Object.values(s.ow.buildings).find(
    (b) => b.owner === pid && buildingDef(b).anchor && b.remaining === 0,
  );
  if (!anchor) return 'needs a finished Rift Anchor';
  if (Object.values(s.ow.units).some((u) => u.owner === pid && u.pact)) return 'you already command a demon';
  if ((s.ow.mana[pid] ?? 0) < PACT_COST) return `needs ${PACT_COST} mana`;
  const gates = s.hell.gates.filter((g) => g.owner === pid && g.reopenTurn === null);
  const demon = s.hell.demons
    .map((d) => ({ d, k: Math.min(...gates.map((g) => hexDistance(g.hex, d.hex))) }))
    .filter((x) => x.k <= PACT_REACH)
    .sort((a, b) => a.k - b.k || (a.d.id < b.d.id ? -1 : 1))[0];
  if (!demon) return `needs a demon within ${PACT_REACH} hexes of one of your gates`;
  return { demonId: demon.d.id, anchorId: anchor.id };
}

/**
 * Gates that fell in this demon phase let a demon loose in the Overworld: by the Rift Anchor for
 * a second gate, or on the way out from the owner's start for a main gate. It acts after the
 * turns of the player whose gate fell.
 */
function overrunsRaiseDemons(s: MatchState, hellEvents: HellEvent[], owEvents: OwEvent[]) {
  for (const e of hellEvents) {
    if (e.t !== 'gateOverrun') continue;
    const g = s.hell.gates.find((x) => x.id === e.gateId);
    if (!g) continue;
    const seat = s.ow.playerOrder.indexOf(g.owner);
    const anchorHex = s.hell.map.anchorHexes[seat];
    const anchor = Object.values(s.ow.buildings).find((b) => b.owner === g.owner && buildingDef(b).anchor);
    let at;
    if (anchorHex && hexEquals(anchorHex, g.hex) && anchor) at = anchor.pos;
    else {
      const start = s.ow.map.starts[seat];
      if (!start) continue;
      const cx = s.ow.map.width / 2 - start.x;
      const cy = s.ow.map.height / 2 - start.y;
      const k = 260 / Math.max(1, Math.hypot(cx, cy));
      at = { x: start.x + cx * k, y: start.y + cy * k };
    }
    summonDemon(s.ow, at, g.owner, owEvents);
  }
}

/** A demon that came out of Hell (the Pact) and was killed goes back to where it started in Hell. */
function slainDemonsGoHome(s: MatchState, owEvents: OwEvent[]) {
  for (const e of owEvents) {
    if (e.t !== 'demonSlain' || !e.lair) continue;
    s.hell.demons.push({ id: newId(s.hell, 'd'), kind: 'resident', hex: e.lair, lair: e.lair, exit: null });
  }
}

export function applyMatchCommand(
  input: MatchState,
  cmd: MatchCommand,
  opts: { inPlace?: boolean } = {},
): MatchApplyResult {
  if (input.status !== 'playing') return fail('game over');
  const s = opts.inPlace ? input : cloneMatch(input);
  let owEvents: OwEvent[] = [];
  let hellEvents: HellEvent[] = [];
  if (s.battle) {
    if (cmd.type === 'hell' || cmd.type === 'pact') return fail('there is no Hell in a battle');
    if (cmd.type === 'enterHell' || cmd.type === 'endTurn') {
      // A battle has no Hell: leaving the Overworld ends the turn. Standing orders walk on first.
      const events: OwEvent[] = [];
      runOrders(s.ow, events);
      const pid = activePlayer(s);
      const ow = applyOwCommand(s.ow, { type: 'endTurn' }, { inPlace: true });
      if (!ow.ok) return ow;
      s.history[pid]?.push(s.earned[pid] ?? 0);
      checkEnd(s);
      s.version++;
      return { ok: true, state: s, owEvents: [...events, ...ow.events], hellEvents };
    }
  }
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
          const cap = foodCap(s.hell, e.player);
          hp.food = Math.min(Math.max(cap, hp.food), hp.food + e.food);
        }
      }
      slainDemonsGoHome(s, owEvents);
      // Destroying a Rift Anchor (or breaking a Rite) closes its gate at once.
      syncHell(s);
      break;
    }
    case 'pact': {
      const pid = activePlayer(s);
      const why = canPact(s, pid);
      if (typeof why === 'string') return fail(why);
      const demon = s.hell.demons.find((d) => d.id === why.demonId)!;
      const anchor = s.ow.buildings[why.anchorId]!;
      s.hell.demons = s.hell.demons.filter((d) => d !== demon);
      s.ow.mana[pid] = (s.ow.mana[pid] ?? 0) - PACT_COST;
      const events: OwEvent[] = [];
      summonDemon(s.ow, anchor.pos, pid, events, {
        owner: pid,
        until: s.ow.turn + PACT_TURNS,
        ...(demon.lair ? { lair: demon.lair } : {}),
      });
      owEvents = events;
      hellEvents = [{ t: 'demonPulled', demonId: demon.id, hex: demon.hex }];
      s.ow.version++;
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
      slainDemonsGoHome(s, owEvents);
      overrunsRaiseDemons(s, hellEvents, owEvents);
      s.phase = 'overworld';
      s.history[pid]?.push(s.earned[pid] ?? 0);
      break;
    }
    case 'resign': {
      if (!s.ow.playerOrder.includes(cmd.player)) return fail('no such player');
      const winner = s.ow.playerOrder.find((p) => p !== cmd.player) ?? null;
      s.ow.status = 'ended';
      s.ow.winner = winner;
      s.ow.version++;
      if (winner) owEvents = [{ t: 'gameEnded', winner, resigned: cmd.player }];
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
 * demon tie-breaks or wanderers, and camouflaged enemies in the woods are left out. Perfect
 * information otherwise.
 */
export function viewForMatch(s: MatchState, playerId: string | null): MatchState {
  // Camouflaged enemies in the woods aren't sent at all, so a client can't peek at them.
  return {
    ...s,
    seed: '',
    ow: { ...seenBy(s.ow, playerId), seed: '', rng: [...REDACTED_RNG] },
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
