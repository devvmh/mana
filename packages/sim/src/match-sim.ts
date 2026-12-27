import type { MatchBot } from '@mana/ai';
import {
  applyMatchCommand,
  type MatchCommand,
  type MatchReplay,
  newMatch,
  seedRng,
  type OwMap,
  type DeepPartial,
  type HellTuning,
} from '@mana/engine';

export type MatchGameResult = {
  seed: string;
  winner: string | null;
  /** Rounds played (both players' turns = 1). */
  rounds: number;
  earned: Record<string, number>;
  /** Who led in mana earned at the snowball checkpoint, if anyone. */
  midLeader: string | null;
  units: Record<string, number>;
  buildings: Record<string, number>;
  commands: number;
  /** The whole game, to watch in the client's replay viewer (when asked for). */
  replay?: MatchReplay;
};

const MAX_COMMANDS_PER_TURN = 300;

/**
 * Play one hot-seat match between two bots. Deterministic for (seed, bots). A match still
 * running at `maxRounds` is a draw.
 */
export function playMatch(opts: {
  seed: string;
  bots: [MatchBot, MatchBot];
  maxRounds?: number;
  checkpoint?: number;
  factions?: Record<string, string>;
  map?: OwMap;
  /** Keep the replay (start state and every command applied). */
  record?: boolean;
  /** Hell tuning overrides for this match (both players). */
  hellTuning?: DeepPartial<HellTuning>;
}): MatchGameResult {
  const maxRounds = opts.maxRounds ?? 60;
  const checkpoint = opts.checkpoint ?? 10;
  const s = newMatch({
    seed: opts.seed,
    ...(opts.factions ? { factions: opts.factions } : {}),
    ...(opts.map ? { map: opts.map } : {}),
    ...(opts.hellTuning ? { hellTuning: opts.hellTuning } : {}),
  });
  const start = opts.record ? (JSON.parse(JSON.stringify(s)) as typeof s) : null;
  const log: MatchCommand[] = [];
  const seats = s.ow.playerOrder;
  const rngs = seats.map((p) => seedRng(`${opts.seed}:${p}`));
  let commands = 0;
  let perTurn = 0;
  while (s.status === 'playing' && s.ow.turn <= maxRounds) {
    const seat = seats.indexOf(s.ow.activePlayer);
    const bot = opts.bots[seat]!;
    const cmd: MatchCommand =
      ++perTurn > MAX_COMMANDS_PER_TURN ? { type: 'endTurn' } : bot.nextCommand(s, rngs[seat]!);
    let r = applyMatchCommand(s, cmd, { inPlace: true });
    let applied = cmd;
    // An illegal command forfeits the rest of the turn.
    if (!r.ok) r = applyMatchCommand(s, (applied = { type: 'endTurn' }), { inPlace: true });
    if (!r.ok) throw new Error(`bot ${bot.name} stuck: ${r.error}`);
    if (start) log.push(applied);
    commands++;
    if (cmd.type === 'endTurn' || !r.ok) perTurn = 0;
    if (r.ok && r.owEvents.some((e) => e.t === 'turnStarted')) perTurn = 0;
  }
  const at = (p: string) => s.history[p]?.[checkpoint] ?? s.history[p]?.at(-1) ?? 0;
  const [a, b] = seats as [string, string];
  const midLeader = at(a) > at(b) ? a : at(b) > at(a) ? b : null;
  const count = <T extends { owner: string }>(xs: T[]) =>
    Object.fromEntries(seats.map((p) => [p, xs.filter((x) => x.owner === p).length]));
  return {
    seed: opts.seed,
    winner: s.winner,
    rounds: Math.min(s.ow.turn, maxRounds),
    earned: { ...s.earned },
    midLeader,
    units: count(Object.values(s.ow.units)),
    buildings: count(Object.values(s.ow.buildings)),
    commands,
    ...(start
      ? {
          replay: {
            v: 1 as const,
            start,
            commands: log,
            names: Object.fromEntries(seats.map((p, i) => [p, `${opts.bots[i]!.name} bot`])),
            title: `Sim ${opts.seed}`,
          },
        }
      : {}),
  };
}

export type MatchSummary = {
  games: number;
  seat1Wins: number;
  seat2Wins: number;
  draws: number;
  avgRounds: number;
  avgEarned: number;
  /** Of decided games with a mid-game mana leader: how often that leader won. 0.5 = no snowball, 1 = pure snowball. */
  snowballIndex: number | null;
};

export function summarizeMatches(results: MatchGameResult[], seats = ['p1', 'p2']): MatchSummary {
  const n = results.length || 1;
  const decided = results.filter((r) => r.winner && r.midLeader);
  const avg = (f: (r: MatchGameResult) => number) =>
    Math.round((results.reduce((t, r) => t + f(r), 0) / n) * 10) / 10;
  return {
    games: results.length,
    seat1Wins: results.filter((r) => r.winner === seats[0]).length,
    seat2Wins: results.filter((r) => r.winner === seats[1]).length,
    draws: results.filter((r) => !r.winner).length,
    avgRounds: avg((r) => r.rounds),
    avgEarned: avg((r) => Object.values(r.earned).reduce((t, x) => t + x, 0) / 2),
    snowballIndex: decided.length
      ? Math.round((decided.filter((r) => r.winner === r.midLeader).length / decided.length) * 100) / 100
      : null,
  };
}
