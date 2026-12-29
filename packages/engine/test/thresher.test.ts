import { describe, expect, it } from 'vitest';
import {
  damage,
  exactClearance,
  forestGuardAt,
  inForest,
  newMatch,
  type OwState,
  type OwUnit,
  targetOf,
  UNIT_DEFS,
} from '../src/index.ts';

const put = (s: OwState, defId: string, owner: string, x: number, y: number) => {
  const d = UNIT_DEFS[defId]!;
  const id = `t${s.nextId++}`;
  const u: OwUnit = {
    id,
    owner,
    defId,
    pos: { x, y },
    hp: d.hp,
    movesLeft: d.move,
    hasAttacked: false,
    movedThisTurn: false,
    fortified: false,
  };
  s.units[id] = u;
  return u;
};

describe('Thresher', () => {
  it('Elders can call one up (the Elder Mother calls only Elders, Treewalkers and Stormcrows)', () => {
    expect(UNIT_DEFS['thorn-elder']!.trains).toContain('thorn-thresher');
    expect(UNIT_DEFS['thorn-sovereign']!.trains).not.toContain('thorn-thresher');
    expect(UNIT_DEFS['thorn-thresher']!.domain).toBe('naval');
  });
});

describe('Thornwild forest guard', () => {
  it('takes a flat point off each hit on its ground units in a forest, never below 1', () => {
    const m = newMatch({ seed: 'woods', factions: { p1: 'thornwild', p2: 'concord' } });
    const s = m.ow;
    // A forest spot, and an open one well away from any forest.
    let woods: { x: number; y: number } | null = null;
    let open: { x: number; y: number } | null = null;
    for (let x = 60; x < s.map.width / 2 && !(woods && open); x += 20)
      for (let y = 60; y < s.map.height - 60 && !(woods && open); y += 20) {
        const p = { x, y };
        if (exactClearance(s.map, p) < 30) continue;
        if (!woods && inForest(s.map, p)) woods = p;
        if (
          !open &&
          !inForest(s.map, p) &&
          !inForest(s.map, { x: x + 40, y }) &&
          !inForest(s.map, { x: x - 40, y })
        )
          open = p;
      }
    expect(UNIT_DEFS['thorn-wolfkin']).toBeDefined();
    const inWoods = put(s, 'thorn-wolfkin', 'p1', woods!.x, woods!.y);
    const inOpen = put(s, 'thorn-wolfkin', 'p1', open!.x, open!.y);
    const spear = put(s, 'sky-spearman', 'p2', 0, 0);
    const hit = (t: OwUnit) => damage(spear, targetOf(s, t.id)!);
    expect(hit(inOpen) - hit(inWoods)).toBe(1);
    expect(forestGuardAt(s, 'p1', woods!)).toBe(1);
    // Other factions get nothing from the woods.
    expect(forestGuardAt(s, 'p2', woods!)).toBe(0);
  });
});
