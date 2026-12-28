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

describe('bot plays Thornwild', () => {
  it('performs the Rite (its second gate) within 25 rounds', async () => {
    const { applyMatchCommand, newMatch, seedRng } = await import('@mana/engine');
    const s = newMatch({ seed: 'econ', factions: { p1: 'thornwild', p2: 'concord' } });
    // The passive side is just its Sovereign, and it can't be killed: otherwise Thornwild's starting
    // army walks over and wins before it needs the Rite (or, facing an army, never saves for it).
    for (const u of Object.values(s.ow.units))
      if (u.owner === 'p2') {
        if (u.defId.endsWith('-sovereign')) u.hp = 1e6;
        else delete s.ow.units[u.id];
      }
    // A passive opponent, so the game lasts long enough to need the Rite.
    const bots = [MATCH_BOTS.greedy!(), MATCH_BOTS.passive!()];
    const rngs = [seedRng('a'), seedRng('b')];
    let per = 0;
    while (s.status === 'playing' && s.ow.turn <= 25 && !(s.ow.rites ?? []).some((r) => r.owner === 'p1')) {
      const seat = s.ow.activePlayer === 'p1' ? 0 : 1;
      const cmd = ++per > 250 ? ({ type: 'endTurn' } as const) : bots[seat]!.nextCommand(s, rngs[seat]!);
      const r = applyMatchCommand(s, cmd, { inPlace: true });
      if (!r.ok)
        applyMatchCommand(s, { type: s.phase === 'hell' ? 'endTurn' : 'enterHell' }, { inPlace: true });
      if (cmd.type === 'endTurn') per = 0;
    }
    expect((s.ow.rites ?? []).some((r) => r.owner === 'p1')).toBe(true);
  });
});

describe('faction bots', () => {
  const pairs = [
    ['sky-flavour', 'concord', 'cin-optimal', 'cinder'],
    ['tide-flavour', 'tidecourt', 'thorn-flavour', 'thornwild'],
  ] as const;
  it.each(pairs)('%s (%s) and %s (%s) build armies', (a, fa, b, fb) => {
    const r = playMatch({
      seed: `fb-${a}`,
      bots: [MATCH_BOTS[a]!(), MATCH_BOTS[b]!()],
      factions: { p1: fa, p2: fb },
      maxRounds: 12,
    });
    // Both sides start with an army; check they earn mana as the game goes.
    expect(r.rounds).toBeGreaterThan(5);
    expect(r.earned.p1).toBeGreaterThan(0);
    expect(r.earned.p2).toBeGreaterThan(0);
  });
});
