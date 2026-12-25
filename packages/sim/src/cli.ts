import { parseArgs } from 'node:util';
import { ENGINE_VERSION, nextFloat, seedRng } from '@mana/engine';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    games: { type: 'string', default: '1' },
  },
});

// M0 placeholder: proves the engine runs headless under Node. Real games arrive with the Hell toy (M1).
const games = Number(values.games);
const rng = seedRng(values.seed);
const start = performance.now();
let checksum = 0;
for (let g = 0; g < games; g++) checksum += nextFloat(rng);
const ms = performance.now() - start;
console.log(
  JSON.stringify({
    engineVersion: ENGINE_VERSION,
    seed: values.seed,
    games,
    checksum,
    ms: Number(ms.toFixed(2)),
  }),
);
