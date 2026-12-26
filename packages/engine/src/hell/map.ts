import { type Hex, type HexKey, hex, hexDistance, hexEquals, hexesInRange, hexKey } from '../hex.ts';
import { nextInt, type RngState } from '../rng.ts';
import type { HellMap, Well } from './types.ts';
import type { HellTuning } from './tuning.ts';

export const ORIGIN = hex(0, 0);

/** Point reflection through the centre. Maps are point-symmetric so two gates get mirror-image land. */
export const reflect = (h: Hex): Hex => hex(-h.q, -h.r);

/**
 * Generate a Hell map: two demon starting hexes near the centre, a gate slot on each side of the edge,
 * and point-symmetric wells (deep by the demons' starts, shallow by the gates, middling between).
 */
export function generateHellMap(rng: RngState, tuning: HellTuning): HellMap {
  const R = tuning.mapRadius;
  const gate0 = hex(-R, Math.floor(R / 2));
  const gateHexes = [gate0, reflect(gate0)];
  // Second-gate slots for Rift Anchors: on the player's own edge, but nearer a lair than the main gate.
  const anchor0 = hex(-Math.ceil(R / 2), -Math.floor(R / 2));
  const anchorHexes = [anchor0, reflect(anchor0)];
  const lair0 = hex(0, -2);
  const lairs = [lair0, reflect(lair0)];
  const wells = new Map<HexKey, Well>();

  const blocked = (h: Hex) =>
    hexEquals(h, ORIGIN) ||
    wells.has(hexKey(h)) ||
    lairs.some((l) => hexEquals(l, h)) ||
    gateHexes.some((g) => hexEquals(g, h)) ||
    anchorHexes.some((g) => hexEquals(g, h)) ||
    hexDistance(h, ORIGIN) > R;
  // No two wells adjacent, so each one is a distinct spot to fight over.
  const spaced = (h: Hex) => [...wells.values()].every((w) => hexDistance(w.hex, h) >= 2);
  const ok = (h: Hex) =>
    !blocked(h) && !blocked(reflect(h)) && spaced(h) && spaced(reflect(h)) && hexDistance(h, reflect(h)) >= 2;

  const pick = (candidates: Hex[], count: number, yieldAmount: number) => {
    const pool = [...candidates];
    let placed = 0;
    while (placed < count && pool.length > 0) {
      const [h] = pool.splice(nextInt(rng, pool.length), 1);
      if (!h || !ok(h)) continue;
      for (const w of [h, reflect(h)]) wells.set(hexKey(w), { hex: w, yield: yieldAmount });
      placed++;
    }
  };

  const ring = (min: number, max: number) =>
    hexesInRange(ORIGIN, R).filter((h) => {
      const d = hexDistance(h, ORIGIN);
      return d >= min && d <= max;
    });

  pick(hexesInRange(lair0, 1), 2, tuning.wells.deep);
  pick(hexesInRange(gate0, 2), 2, tuning.wells.shallow);
  pick(ring(3, 5), 4, tuning.wells.middling);
  pick(ring(5, R), 2, tuning.wells.shallow);

  return { radius: R, wells: Object.fromEntries(wells), lairs, gateHexes, anchorHexes };
}
