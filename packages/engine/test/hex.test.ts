import { describe, expect, it } from 'vitest';
import {
  hex,
  hexDistance,
  hexesInRange,
  hexKey,
  hexNeighbors,
  hexToPixel,
  parseHexKey,
  pixelToHex,
} from '../src/index.ts';

describe('hex math', () => {
  it('has six neighbours, all at distance 1', () => {
    const origin = hex(0, 0);
    const ns = hexNeighbors(origin);
    expect(ns).toHaveLength(6);
    for (const n of ns) expect(hexDistance(origin, n)).toBe(1);
    expect(new Set(ns.map(hexKey)).size).toBe(6);
  });

  it('computes distance symmetrically', () => {
    expect(hexDistance(hex(0, 0), hex(3, -1))).toBe(3);
    expect(hexDistance(hex(3, -1), hex(0, 0))).toBe(3);
    expect(hexDistance(hex(-2, 4), hex(2, -4))).toBe(8);
  });

  it('returns 3r(r+1)+1 hexes in range', () => {
    for (const r of [0, 1, 2, 7]) {
      const hexes = hexesInRange(hex(1, -2), r);
      expect(hexes).toHaveLength(3 * r * (r + 1) + 1);
      for (const h of hexes) expect(hexDistance(h, hex(1, -2))).toBeLessThanOrEqual(r);
    }
  });

  it('round-trips hex → pixel → hex', () => {
    for (const h of hexesInRange(hex(0, 0), 7)) {
      expect(pixelToHex(hexToPixel(h, 32), 32)).toEqual(h);
    }
  });

  it('maps points near a centre to that hex', () => {
    const c = hexToPixel(hex(2, 3), 20);
    expect(pixelToHex({ x: c.x + 5, y: c.y - 5 }, 20)).toEqual(hex(2, 3));
  });

  it('round-trips keys and never produces -0', () => {
    expect(parseHexKey(hexKey(hex(-3, 5)))).toEqual(hex(-3, 5));
    expect(hexKey(hex(-0, 0))).toBe('0,0');
    expect(() => parseHexKey('nope')).toThrow();
  });
});
