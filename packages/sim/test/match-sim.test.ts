import { MATCH_BOTS } from '@mana/ai';
import { describe, expect, it } from 'vitest';
import { playMatch, summarizeMatches } from '../src/match-sim.ts';

describe('match simulator', () => {
  const play = (seed: string) =>
    playMatch({ seed, bots: [MATCH_BOTS.greedy!(), MATCH_BOTS.greedy!()], maxRounds: 12, checkpoint: 6 });

  it('is deterministic for a seed', () => {
    expect(play('det')).toEqual(play('det'));
  });

  it('bots build an economy and earn mana', () => {
    const r = play('eco');
    expect(r.rounds).toBeGreaterThan(5);
    expect(r.buildings.p1).toBeGreaterThan(1);
    expect(r.earned.p1! + r.earned.p2!).toBeGreaterThan(10);
    const sum = summarizeMatches([r]);
    expect(sum.games).toBe(1);
  });
});
