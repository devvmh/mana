import { FACTIONS, newMatch } from '@mana/engine';
import { describe, expect, it } from 'vitest';
import { fitChimeras, makeChimera, registerPool } from '../src/chimera.ts';
import formula from '../src/cost-formula.json' with { type: 'json' };

describe('Chimera factions', () => {
  it('is a new, valid faction for every seed, priced by the formula', () => {
    const a = makeChimera('t-1', formula);
    const unitsA = Object.keys(FACTIONS.chimera!.units).sort();
    const b = makeChimera('t-2', formula);
    expect(a.data).not.toEqual(b.data);
    expect(unitsA.length).toBeGreaterThan(3);
    expect(Object.values(FACTIONS.chimera!.units).every((u) => u.cost >= 0)).toBe(true);
    // Same seed, same faction.
    expect(makeChimera('t-1', formula).data).toEqual(a.data);
    const s = newMatch({ seed: 'c', factions: { p1: 'chimera', p2: 'concord' } });
    expect(Object.values(s.ow.units).some((u) => u.owner === 'p1' && u.defId.startsWith('chi-'))).toBe(true);
  });

  it('registers a pool of generated fighters', () => {
    expect(registerPool('p', 5, formula)).toHaveLength(5);
  });

  it('finds a feature that drives the score', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      seed: `${i}`,
      features: { strong: i % 2, noise: (i * 7) % 3 },
      wins: i % 2 ? 12 : 4,
      draws: 0,
      games: 16,
    }));
    const fit = fitChimeras(rows, 50);
    const strong = fit.effects.find((e) => e.feature === 'strong')!;
    expect(strong.effect).toBeGreaterThan(0.4);
  });
});
