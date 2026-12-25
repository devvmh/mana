import { describe, expect, it } from 'vitest';
import { nextFloat, nextInt, pick, seedRng } from '../src/index.ts';

describe('seeded rng', () => {
  it('is deterministic for a seed', () => {
    const a = seedRng('demons');
    const b = seedRng('demons');
    const seqA = Array.from({ length: 50 }, () => nextFloat(a));
    const seqB = Array.from({ length: 50 }, () => nextFloat(b));
    expect(seqA).toEqual(seqB);
  });

  it('differs between seeds', () => {
    const a = seedRng('seed-1');
    const b = seedRng('seed-2');
    expect(nextFloat(a)).not.toBe(nextFloat(b));
  });

  it('resumes from serialised state', () => {
    const s = seedRng('save-me');
    nextFloat(s);
    const saved = JSON.parse(JSON.stringify(s));
    expect(nextFloat(saved)).toBe(nextFloat(s));
  });

  it('stays in range and covers every bucket', () => {
    const s = seedRng('range');
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6000; i++) {
      const f = nextFloat(s);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const k = nextInt(s, 6);
      counts[k] = (counts[k] ?? 0) + 1;
    }
    for (const c of counts) expect(c).toBeGreaterThan(800);
  });

  it('rejects bad bounds and empty picks', () => {
    const s = seedRng('x');
    expect(() => nextInt(s, 0)).toThrow();
    expect(() => pick(s, [])).toThrow();
    expect(pick(s, ['only'])).toBe('only');
  });
});
