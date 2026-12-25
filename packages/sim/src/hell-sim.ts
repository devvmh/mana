import type { HellBot } from '@mana/ai';
import {
  applyHellCommand,
  type DeepPartial,
  type HellCommand,
  type HellTuning,
  hellScore,
  newHellGame,
  seedRng,
} from '@mana/engine';

export type HellGameResult = {
  seed: string;
  score: number;
  harvested: number;
  burst: number;
  devoured: number;
  corrupted: number;
  killedByLarvae: number;
  larvaeKilled: number;
  husksCleared: number;
  larvaeHatched: number;
  overruns: number;
  wanderers: number;
  spawned: number;
  commands: number;
};

const MAX_COMMANDS_PER_TURN = 200;

/** Play one solo Hell game with a bot. Deterministic for (seed, bot, tuning). */
export function playHellGame(opts: {
  seed: string;
  bot: HellBot;
  maxTurns?: number;
  tuning?: DeepPartial<HellTuning>;
}): HellGameResult {
  const state = newHellGame({
    seed: opts.seed,
    ...(opts.maxTurns !== undefined && { maxTurns: opts.maxTurns }),
    ...(opts.tuning !== undefined && { tuning: opts.tuning }),
  });
  const botRng = seedRng(`${opts.seed}:bot`);
  let commands = 0;
  let larvaeHatched = 0;
  let perTurn = 0;
  while (state.status === 'playing') {
    const turn = state.turn;
    const cmd: HellCommand =
      ++perTurn > MAX_COMMANDS_PER_TURN ? { type: 'endTurn' } : opts.bot.nextCommand(state, botRng);
    let r = applyHellCommand(state, cmd, { inPlace: true });
    // A bot that proposes an illegal command forfeits the rest of its turn.
    if (!r.ok) r = applyHellCommand(state, { type: 'endTurn' }, { inPlace: true });
    if (!r.ok) throw new Error(`bot ${opts.bot.name} stuck: ${r.error}`);
    commands++;
    larvaeHatched += r.events.filter((e) => e.t === 'larvaHatched').length;
    if (state.turn !== turn || state.status !== 'playing') perTurn = 0;
  }
  const p = state.players[state.playerOrder[0] ?? 'p1'];
  const st = p?.stats;
  return {
    seed: opts.seed,
    score: hellScore(state),
    harvested: st?.harvested ?? 0,
    burst: st?.burst ?? 0,
    devoured: st?.devoured ?? 0,
    corrupted: st?.corrupted ?? 0,
    killedByLarvae: st?.killedByLarvae ?? 0,
    larvaeKilled: st?.larvaeKilled ?? 0,
    husksCleared: st?.husksCleared ?? 0,
    larvaeHatched,
    overruns: st?.overruns ?? 0,
    wanderers: state.wanderer.arrivals,
    spawned: st?.spawned ?? 0,
    commands,
  };
}

export type Summary = Record<string, { mean: number; min: number; p50: number; max: number }>;

export function summarize(results: HellGameResult[]): Summary {
  const keys = Object.keys(results[0] ?? {}).filter((k) => k !== 'seed') as (keyof HellGameResult)[];
  const out: Summary = {};
  for (const k of keys) {
    const vals = results.map((r) => Number(r[k])).sort((a, b) => a - b);
    const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
    out[k] = {
      mean: Math.round(mean * 100) / 100,
      min: vals[0] ?? 0,
      p50: vals[Math.floor(vals.length / 2)] ?? 0,
      max: vals[vals.length - 1] ?? 0,
    };
  }
  return out;
}
