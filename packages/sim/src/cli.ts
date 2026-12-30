import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BOTS, MATCH_BOTS } from '@mana/ai';
import {
  type DeepPartial,
  ENGINE_VERSION,
  FACTIONS,
  type HellTuning,
  OW_MAPS,
  PLAYABLE_FACTIONS,
  resolveTuning,
} from '@mana/engine';
import { type HellGameResult, playHellGame, summarize } from './hell-sim.ts';
import { type MatchGameResult, playMatch, summarizeMatches } from './match-sim.ts';

/** The fitted cost formula (see docs/costs.md and docs/sops/). */
const FORMULA_FILE = new URL('./cost-formula.json', import.meta.url).pathname;

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'hell' },
    bots: { type: 'string', default: 'greedy,greedy' },
    rounds: { type: 'string', default: '60' },
    factions: { type: 'string' },
    matchups: { type: 'boolean', default: false },
    shard: { type: 'string' },
    chassis: { type: 'string' },
    maps: { type: 'string' },
    in: { type: 'string' },
    pool: { type: 'string' },
    write: { type: 'boolean', default: false },
    formula: { type: 'string' },
    map: { type: 'string' },
    bot: { type: 'string', default: 'greedy' },
    games: { type: 'string', default: '200' },
    seed: { type: 'string', default: '1' },
    turns: { type: 'string', default: '15' },
    tuning: { type: 'string' },
    out: { type: 'string' },
    replays: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

/** With --replays: write the game's replay to <dir>/<seed>.json, and keep it out of --out. */
function saveReplay(r: MatchGameResult) {
  if (!values.replays || !r.replay) return;
  mkdirSync(values.replays, { recursive: true });
  writeFileSync(join(values.replays, `${r.seed}.json`), JSON.stringify(r.replay));
  delete r.replay;
}

if (values.help) {
  console.log(`Usage: npm run sim -- [options]
  --mode <m>         hell (solo Hell, default) | match (full hot-seat match, bot vs bot) | costs | costs-fit | chimera | chimera-fit (see docs/sops/)

Match mode:
  --bots <a,b>       seat 1 and seat 2 bots: ${Object.keys(MATCH_BOTS).join(' | ')} (default greedy,greedy)
  --rounds <n>       round limit; unfinished matches are draws (default 60)
  --factions <a,b>   seat 1 and seat 2 factions: ${PLAYABLE_FACTIONS.join(' | ')} | generic (default generic)
  --map <id>         Overworld map: ${Object.keys(OW_MAPS).join(' | ')} (default river-crossing)
  --matchups         play every faction pairing, both seat orders, and print a win-rate table
  --replays <dir>    save each game as a replay file (open it from the client's Replays page)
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

if (values.mode === 'costs' || values.mode === 'costs-fit') {
  // Skirmishes for the cost formula, then the fit. --pool N adds N generated fighters (to price
  // keywords); every shard and the fit must use the same --pool and --seed.
  const { costJobs, fitCosts, FORMULA_FEATURES, runCostJob, toFormula } = await import('./costs.ts');
  const { registerPool } = await import('./chimera.ts');
  const formula = JSON.parse(readFileSync(FORMULA_FILE, 'utf8'));
  if (Number(values.pool ?? 0) > 0) registerPool(`pool-${values.seed}`, Number(values.pool), formula);
  if (values.mode === 'costs') {
    const [k, n] = (values.shard ?? '0/1').split('/').map(Number);
    const jobs = costJobs().filter((_, i) => i % n! === k!);
    const lines = jobs.map((j) => JSON.stringify(runCostJob(j)));
    if (values.out) writeFileSync(values.out, lines.join('\n') + '\n');
    else console.log(lines.join('\n'));
    process.exit(0);
  }
  const rs = (values.in ?? '')
    .split(',')
    .filter(Boolean)
    .flatMap((f) =>
      readFileSync(f, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
    );
  const fit = fitCosts(rs);
  if (values.write) {
    writeFileSync(FORMULA_FILE, JSON.stringify(toFormula(fit), null, 2) + '\n');
    console.log(`wrote ${FORMULA_FILE}`);
  }
  if (values.json) console.log(JSON.stringify(fit, null, 2));
  else {
    console.log(
      `calibration k ${fit.k.toFixed(2)} (score ≈ tanh(k · ln mana ratio)) · ${fit.skirmishes} skirmishes`,
    );
    console.log(`ln cost = ${FORMULA_FEATURES.map((n, i) => `${fit.beta[i]!.toFixed(2)}·${n}`).join(' + ')}`);
    console.table(
      Object.fromEntries(
        fit.units
          .filter((u) => !u.id.startsWith('chp-'))
          .sort((a, b) => b.fair / b.cost - a.fair / a.cost)
          .map((u) => [
            u.id,
            { cost: u.cost, 'sim-fair': +u.fair.toFixed(1), formula: +u.formula.toFixed(1) },
          ]),
      ),
    );
    console.log('faction price level (current ÷ formula):');
    console.table(
      Object.fromEntries(Object.entries(fit.factionLevel).map(([f, v]) => [f, +Math.exp(v).toFixed(2)])),
    );
  }
  process.exit(0);
}

if (values.mode === 'costs-price') {
  // Formula prices for every faction unit, from cost-formula.json (no sims). See docs/sops/.
  const { formulaCost } = await import('./costs.ts');
  const formula = JSON.parse(readFileSync(FORMULA_FILE, 'utf8'));
  const rows = PLAYABLE_FACTIONS.flatMap((f) =>
    Object.values(FACTIONS[f]!.units)
      .filter((u) => u.attack > 0 && !u.builder && !u.sovereign && !(u.trains ?? []).length)
      .map((u) => {
        const price = formulaCost(formula, u);
        return [
          u.id,
          {
            cost: u.cost,
            formula: +price.toFixed(1),
            'off by': `${Math.round((u.cost / price - 1) * 100)}%`,
          },
        ];
      }),
  );
  console.log(`formula fitted ${formula.fitted} on ${formula.units} units, ${formula.skirmishes} skirmishes`);
  console.table(Object.fromEntries(rows));
  process.exit(0);
}

if (values.mode === 'chimera') {
  // Generated factions against the real ones: each Chimera plays every faction, both maps, both
  // seats (normal bots). --games N Chimeras, --shard k/n, --out f.jsonl (one line per Chimera).
  const { makeChimera } = await import('./chimera.ts');
  // --formula <file>: try a candidate formula without touching cost-formula.json.
  const formula = JSON.parse(readFileSync(values.formula ?? FORMULA_FILE, 'utf8'));
  const [k, n] = (values.shard ?? '0/1').split('/').map(Number);
  const count = values.games === '200' ? 40 : Number(values.games);
  const lines: string[] = [];
  for (let i = k!; i < count; i += n!) {
    const seed = `${values.seed}-c${i}`;
    const chassis = values.chassis?.split(',');
    const { features } = makeChimera(seed, formula, chassis ? { chassis } : {});
    let wins = 0;
    let draws = 0;
    let games = 0;
    for (const foe of PLAYABLE_FACTIONS)
      for (const m of values.maps?.split(',') ?? ['river-crossing', 'river-delta'])
        for (const seat of [0, 1]) {
          const factions = seat === 0 ? { p1: 'chimera', p2: foe } : { p1: foe, p2: 'chimera' };
          const r = playMatch({
            seed: `${seed}-${foe}-${m}`,
            bots: [MATCH_BOTS.normal!(), MATCH_BOTS.normal!()],
            factions,
            map: OW_MAPS[m]!,
            maxRounds: Number(values.rounds),
          });
          games++;
          if (r.winner === null) draws++;
          else if (r.winner === (seat === 0 ? 'p1' : 'p2')) wins++;
        }
    lines.push(JSON.stringify({ seed, features, wins, draws, games }));
    if (!values.out) console.log(lines.at(-1));
  }
  if (values.out) writeFileSync(values.out, lines.join('\n') + '\n');
  process.exit(0);
}

if (values.mode === 'chimera-fit') {
  // Which features predict a Chimera winning? Mispriced ones do. --in a.jsonl,b.jsonl
  const { fitChimeras } = await import('./chimera.ts');
  const rows = (values.in ?? '')
    .split(',')
    .filter(Boolean)
    .flatMap((f) =>
      readFileSync(f, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
    );
  const fit = fitChimeras(rows);
  console.log(
    `${rows.length} Chimeras · mean score ${fit.mean.toFixed(3)} (0.5 = an even faction; a draw counts half)`,
  );
  console.table(
    Object.fromEntries(
      fit.effects
        .sort((a, b) => Math.abs(b.effect / b.se) - Math.abs(a.effect / a.se))
        .map((e) => [
          e.feature,
          { effect: +e.effect.toFixed(3), '±': +e.se.toFixed(3), z: +(e.effect / e.se).toFixed(1) },
        ]),
    ),
  );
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
  const map = values.map ? OW_MAPS[values.map] : undefined;
  if (values.map && !map) {
    console.error(`unknown map ${values.map}`);
    process.exit(1);
  }
  if (values.matchups) {
    const rows: Record<string, string>[] = [];
    const start = performance.now();
    for (const f1 of PLAYABLE_FACTIONS) {
      for (const f2 of PLAYABLE_FACTIONS) {
        const rs: MatchGameResult[] = [];
        for (let i = 0; i < games; i++) {
          rs.push(
            playMatch({
              seed: `${values.seed}-${f1}-${f2}-${i}`,
              bots: [makers[0]!(), makers[1]!()],
              maxRounds,
              factions: { p1: f1, p2: f2 },
              ...(map ? { map } : {}),
              record: !!values.replays,
            }),
          );
          saveReplay(rs.at(-1)!);
        }
        const sum = summarizeMatches(rs);
        rows.push({
          'seat 1': f1,
          'seat 2': f2,
          'seat 1 wins': `${sum.seat1Wins}`,
          'seat 2 wins': `${sum.seat2Wins}`,
          draws: `${sum.draws}`,
          rounds: `${sum.avgRounds}`,
          snowball: `${sum.snowballIndex ?? '-'}`,
        });
      }
    }
    // Faction totals across both seats.
    const totals = Object.fromEntries(PLAYABLE_FACTIONS.map((f) => [f, { wins: 0, games: 0 }]));
    for (const r of rows) {
      const n = Number(r['seat 1 wins']) + Number(r['seat 2 wins']) + Number(r.draws);
      // A draw counts half a win for each side, so the four factions' scores add up to 200.
      totals[r['seat 1']!]!.wins += Number(r['seat 1 wins']) + Number(r.draws) / 2;
      totals[r['seat 1']!]!.games += n;
      totals[r['seat 2']!]!.wins += Number(r['seat 2 wins']) + Number(r.draws) / 2;
      totals[r['seat 2']!]!.games += n;
    }
    if (values.json) console.log(JSON.stringify({ rows, totals }, null, 2));
    else {
      console.log(
        `Matchups · ${names.join(' vs ')} bots · ${games} games per pairing · ${Math.round(performance.now() - start)} ms`,
      );
      console.table(rows);
      console.table(
        Object.fromEntries(
          Object.entries(totals).map(([f, t]) => [
            FACTIONS[f]?.name ?? f,
            { 'score %': Math.round((t.wins / Math.max(1, t.games)) * 100), games: t.games },
          ]),
        ),
      );
    }
    process.exit(0);
  }
  const factionPair = values.factions?.split(',');
  const factions =
    factionPair && factionPair.length === 2 ? { p1: factionPair[0]!, p2: factionPair[1]! } : undefined;
  const results: MatchGameResult[] = [];
  const start = performance.now();
  for (let i = 0; i < games; i++) {
    results.push(
      playMatch({
        seed: `${values.seed}-${i}`,
        bots: [makers[0]!(), makers[1]!()],
        maxRounds,
        ...(factions ? { factions } : {}),
        ...(map ? { map } : {}),
        record: !!values.replays,
      }),
    );
    saveReplay(results.at(-1)!);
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
