import { greedyBot, randomBot } from '@mana/ai';
import { describe, expect, it } from 'vitest';
import { playHellGame, summarize } from '../src/hell-sim.ts';

describe('hell simulator', () => {
  it('plays full games deterministically', () => {
    const a = playHellGame({ seed: 's1', bot: greedyBot() });
    const b = playHellGame({ seed: 's1', bot: greedyBot() });
    expect(a).toEqual(b);
    expect(a.commands).toBeGreaterThan(15);
  });

  it('greedy beats random on average', () => {
    const seeds = Array.from({ length: 20 }, (_, i) => `cmp-${i}`);
    const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
    const greedy = mean(seeds.map((seed) => playHellGame({ seed, bot: greedyBot() }).score));
    const random = mean(seeds.map((seed) => playHellGame({ seed, bot: randomBot() }).score));
    expect(greedy).toBeGreaterThan(random);
  });

  it('applies tuning overrides', () => {
    const rich = playHellGame({
      seed: 't',
      bot: greedyBot(),
      tuning: { wells: { shallow: 10 }, scent: { harvestBelow: 99 } },
    });
    const poor = playHellGame({ seed: 't', bot: greedyBot() });
    expect(rich.harvested).toBeGreaterThan(poor.harvested);
  });

  it('summarizes results', () => {
    const s = summarize([playHellGame({ seed: 'x', bot: randomBot() })]);
    expect(s.score).toBeDefined();
  });
});
