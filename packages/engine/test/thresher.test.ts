import { describe, expect, it } from 'vitest';
import {
  applyOwCommand,
  boardSpot,
  canBoard,
  damage,
  exactClearance,
  forestGuardAt,
  inForest,
  newMatch,
  type OwState,
  type OwUnit,
  targetOf,
  unloadSpots,
  UNIT_DEFS,
} from '../src/index.ts';
import './carriers.ts';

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

/** A Thornwild match with a Thresher in the river and a Wolfkin on the west bank beside it. */
function setup() {
  const m = newMatch({ seed: 'shark', factions: { p1: 'thornwild', p2: 'concord' } });
  const s = m.ow;
  const y = 610;
  // Walk east from the west bank until the river is deep enough to float a Thresher.
  let x = 900;
  while (exactClearance(s.map, { x, y }, 'naval') < 16) x += 2;
  const shark = put(s, 'test-thresher', 'p1', x + 4, y);
  let bx = x - 30;
  while (exactClearance(s.map, { x: bx, y }, 'ground') < 12) bx -= 2;
  const wolf = put(s, 'thorn-wolfkin', 'p1', bx, y);
  return { s, shark, wolf };
}

const ok = (s: OwState, cmd: Parameters<typeof applyOwCommand>[1]) => {
  const r = applyOwCommand(s, cmd);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe('Thresher (carry)', () => {
  it('a unit out of reach walks over and climbs aboard in one command', () => {
    const { s, shark, wolf } = setup();
    wolf.pos = { x: wolf.pos.x - 120, y: wolf.pos.y };
    expect(canBoard(s, wolf.id, shark.id)).toBe('too far away to climb aboard');
    expect(boardSpot(s, wolf.id, shark.id)).not.toBeNull();
    const r = ok(s, { type: 'board', unitId: wolf.id, carrierId: shark.id });
    expect(r.events.map((e) => e.t)).toEqual(expect.arrayContaining(['moved', 'boarded']));
    expect(r.state.units[shark.id]!.cargo?.[0]?.id).toBe(wolf.id);
    // Too far to reach this turn: refused, and nothing moves.
    const far = setup();
    far.wolf.pos = { x: far.wolf.pos.x - 700, y: far.wolf.pos.y };
    expect(boardSpot(far.s, far.wolf.id, far.shark.id)).toBeNull();
    expect(applyOwCommand(far.s, { type: 'board', unitId: far.wolf.id, carrierId: far.shark.id }).ok).toBe(
      false,
    );
  });

  it('Elders can call one up (the Elder Mother calls only Elders, Treewalkers and Stormcrows)', () => {
    expect(UNIT_DEFS['thorn-elder']!.trains).toContain('thorn-thresher');
    expect(UNIT_DEFS['thorn-sovereign']!.trains).not.toContain('thorn-thresher');
    expect(UNIT_DEFS['thorn-thresher']!.domain).toBe('naval');
  });

  it('a unit boards, rides off the map, and lands on a bank', () => {
    const { s, shark, wolf } = setup();
    expect(canBoard(s, wolf.id, shark.id)).toBeNull();
    let r = ok(s, { type: 'board', unitId: wolf.id, carrierId: shark.id });
    expect(r.state.units[wolf.id]).toBeUndefined();
    expect(r.state.units[shark.id]!.cargo?.[0]?.id).toBe(wolf.id);
    expect(r.events).toContainEqual({ t: 'boarded', unitId: wolf.id, carrierId: shark.id });
    // Only one rider at a time.
    const s2 = r.state;
    const other = put(s2, 'thorn-spitter', 'p1', wolf.pos.x, wolf.pos.y);
    expect(canBoard(s2, other.id, shark.id)).toMatch(/already carrying/);
    delete s2.units[other.id];
    const spot = unloadSpots(s2, shark.id)[0]!;
    expect(spot).toBeDefined();
    r = ok(s2, { type: 'unload', carrierId: shark.id, to: spot });
    expect(r.state.units[wolf.id]!.pos).toEqual(spot);
    expect(r.state.units[wolf.id]!.movesLeft).toBe(0);
    expect(r.state.units[shark.id]!.cargo).toBeUndefined();
  });

  it("can't land in the water or too far away", () => {
    const { s, shark, wolf } = setup();
    const r = ok(s, { type: 'board', unitId: wolf.id, carrierId: shark.id });
    const wet = { x: shark.pos.x + 30, y: shark.pos.y };
    expect(applyOwCommand(r.state, { type: 'unload', carrierId: shark.id, to: wet }).ok).toBe(false);
    const far = { x: shark.pos.x - 400, y: shark.pos.y };
    expect(applyOwCommand(r.state, { type: 'unload', carrierId: shark.id, to: far }).ok).toBe(false);
  });

  it('fliers, ships and units too far away can’t board', () => {
    const { s, shark, wolf } = setup();
    const crow = put(s, 'thorn-stormcrow', 'p1', wolf.pos.x, wolf.pos.y - 30);
    expect(canBoard(s, crow.id, shark.id)).toMatch(/can't ride/);
    const far = put(s, 'thorn-wolfkin', 'p1', wolf.pos.x - 300, wolf.pos.y);
    expect(canBoard(s, far.id, shark.id)).toMatch(/too far/);
  });

  it('if the Thresher dies, its rider drowns', () => {
    const { s, shark, wolf } = setup();
    const r = ok(s, { type: 'board', unitId: wolf.id, carrierId: shark.id });
    const s2 = r.state;
    s2.units[shark.id]!.hp = 1;
    // An enemy archer finishes it off on Concord's turn.
    s2.activePlayer = 'p2';
    const bow = put(s2, 'sky-longbow', 'p2', shark.pos.x + 150, shark.pos.y);
    const hit = ok(s2, { type: 'attack', unitId: bow.id, targetId: shark.id });
    expect(hit.state.units[shark.id]).toBeUndefined();
    expect(hit.state.units[wolf.id]).toBeUndefined();
    expect(hit.events).toContainEqual({ t: 'drowned', unitId: wolf.id });
  });

  it('a Sovereign that drowns loses the game', () => {
    const { s, shark } = setup();
    const queen = Object.values(s.units).find((u) => u.defId === 'thorn-sovereign')!;
    queen.pos = { x: shark.pos.x - 40, y: shark.pos.y };
    // Make room on the bank where the Wolfkin stood.
    for (const u of Object.values(s.units))
      if (u.defId === 'thorn-wolfkin' && Math.abs(u.pos.y - shark.pos.y) < 40) delete s.units[u.id];
    let bx = shark.pos.x - 30;
    while (exactClearance(s.map, { x: bx, y: shark.pos.y }, 'ground') < 18) bx -= 2;
    queen.pos = { x: bx, y: shark.pos.y };
    const r = ok(s, { type: 'board', unitId: queen.id, carrierId: shark.id });
    const s2 = r.state;
    s2.units[shark.id]!.hp = 1;
    s2.activePlayer = 'p2';
    const bow = put(s2, 'sky-longbow', 'p2', shark.pos.x + 150, shark.pos.y);
    const hit = ok(s2, { type: 'attack', unitId: bow.id, targetId: shark.id });
    expect(hit.state.status).toBe('ended');
    expect(hit.state.winner).toBe('p2');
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
