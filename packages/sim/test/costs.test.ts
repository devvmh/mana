import { UNIT_DEFS } from '@mana/engine';
import { describe, expect, it } from 'vitest';
import { combatUnits, skirmish, squads } from '../src/costs.ts';

describe('cost skirmishes', () => {
  it('sizes squads to near-equal mana', () => {
    const [na, nb] = squads('sky-spearman', 'cin-thrall', 30);
    const [ca, cb] = [UNIT_DEFS['sky-spearman']!.cost, UNIT_DEFS['cin-thrall']!.cost];
    expect(Math.abs(na * ca - nb * cb)).toBeLessThanOrEqual(ca);
  });

  it('prices only faction units that fight', () => {
    expect(combatUnits()).toContain('cin-brute');
    expect(combatUnits()).not.toContain('tide-fishingBoat');
    expect(combatUnits().some((u) => u.endsWith('-builder') || u.endsWith('-sovereign'))).toBe(false);
  });

  it('the bigger squad of the same unit wins', () => {
    const r = skirmish({ a: 'cin-brute', b: 'cin-brute', na: 5, nb: 3, arena: 'open', seat: 0, seed: 't' });
    expect(r.score).toBeGreaterThan(0.3);
    expect(r.turns).toBeLessThan(80);
  });
});
