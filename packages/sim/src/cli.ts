import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BOTS, MATCH_BOTS } from '@mana/ai';
import { type DeepPartial, ENGINE_VERSION, type HellTuning, resolveTuning } from '@mana/engine';
import { type HellGameResult, playHellGame, summarize } from './hell-sim.ts';
import { type MatchGameResult, playMatch, summarizeMatches } from './match-sim.ts';

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'hell' },
    bots: { type: 'string', default: 'greedy,greedy' },
    rounds: { type: 'string', default: '60' },
    bot: { type: 'string', default: 'greedy' },
    games: { type: 'string', default: '200' },
    seed: { type: 'string', default: '1' },
    turns: { type: 'string', default: '15' },
    tuning: { type: 'string' },
    out: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (values.help) {
  console.log(`Usage: npm run sim -- [options]
  --mode <m>         hell (solo Hell, default) | match (full hot-seat match, bot vs bot)

Match mode:
  --bots <a,b>       seat 1 and seat 2 bots: ${Object.keys(MATCH_BOTS).join(' | ')} (default greedy,greedy)
  --rounds <n>       round limit; unfinished matches are draws (default 60)
  --games, --seed, --out, --json as below (default 40 games)

Hell mode:
  --bot <name>       ${Object.keys(BOTS).join(' | ')} (default greedy)
  --games <n>        games to play (default 200)
  --seed <s>         base seed; game i uses "<s>-<i>" (default 1)
  --turns <n>        turns per game (default 15)
  --tuning <file>    JSON overrides for the Hell tuning (see packages/engine/src/hell/tuning.ts)
  --out <file>       write one JSON line per game
  --json             print the summary as JSON`);
  process.exit(0);
}

if (values.mode === 'match') {
  const names = values.bots.split(',');
  const makers = names.map((n) => MATCH_BOTS[n]);
  if (names.length !== 2 || makers.some((m) => !m)) {
    console.error(`--bots needs two of: ${Object.keys(MATCH_BOTS).join(', ')}`);
    process.exit(1);
  }
  const games = values.games === '200' ? 40 : Number(values.games);
  const maxRounds = Number(values.rounds);
  const results: MatchGameResult[] = [];
  const start = performance.now();
  for (let i = 0; i < games; i++) {
    results.push(playMatch({ seed: `${values.seed}-${i}`, bots: [makers[0]!(), makers[1]!()], maxRounds }));
  }
  const ms = performance.now() - start;
  if (values.out) writeFileSync(values.out, results.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const summary = summarizeMatches(results);
  const meta = {
    engineVersion: ENGINE_VERSION,
    bots: names,
    games,
    maxRounds,
    seed: values.seed,
    ms: Math.round(ms),
  };
  if (values.json) console.log(JSON.stringify({ meta, summary }, null, 2));
  else {
    console.log(`Match sim · ${names.join(' vs ')} · ${games} games · ≤${maxRounds} rounds · ${meta.ms} ms`);
    console.table(summary);
  }
  process.exit(0);
}

const makeBot = BOTS[values.bot];
if (!makeBot) {
  console.error(`Unknown bot "${values.bot}". Try: ${Object.keys(BOTS).join(', ')}`);
  process.exit(1);
}
const tuning = values.tuning
  ? (JSON.parse(readFileSync(values.tuning, 'utf8')) as DeepPartial<HellTuning>)
  : undefined;
if (tuning) resolveTuning(tuning); // validate keys up front

const games = Number(values.games);
const maxTurns = Number(values.turns);
const results: HellGameResult[] = [];
const start = performance.now();
for (let i = 0; i < games; i++) {
  results.push(
    playHellGame({
      seed: `${values.seed}-${i}`,
      bot: makeBot(),
      maxTurns,
      ...(tuning !== undefined && { tuning }),
    }),
  );
}
const ms = performance.now() - start;

if (values.out) writeFileSync(values.out, results.map((r) => JSON.stringify(r)).join('\n') + '\n');

const summary = summarize(results);
const meta = {
  engineVersion: ENGINE_VERSION,
  bot: values.bot,
  games,
  turns: maxTurns,
  seed: values.seed,
  tuning: values.tuning ?? 'default',
  ms: Math.round(ms),
  gamesPerSec: Math.round((games / ms) * 1000),
};

if (values.json) {
  console.log(JSON.stringify({ meta, summary }, null, 2));
} else {
  console.log(
    `Hell sim · ${meta.bot} bot · ${games} games × ${maxTurns} turns · ${meta.ms} ms (${meta.gamesPerSec} games/s)`,
  );
  console.table(summary);
}
