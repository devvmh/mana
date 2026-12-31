import { describe, expect, it } from 'vitest';
import {
  applyOwCommand,
  dist,
  inForest,
  inWater,
  newMatch,
  OW_MAPS,
  unitDef,
  type OwCommand,
  type OwEvent,
  type OwState,
  type OwUnit,
} from '../src/index.ts';

/** A match's Overworld on a real map, with only the given units (and both Sovereigns, kept far off). */
function world(map: string, factions: { p1: string; p2: string }): OwState {
  const s = newMatch({ seed: 'g', factions, map: OW_MAPS[map]! }).ow;
  const sovs = Object.values(s.units).filter((u) => unitDef(u).sovereign);
  s.units = Object.fromEntries(sovs.map((u) => [u.id, u]));
  s.buildings = {};
  s.mana.p1 = 20;
  return s;
}

function put(s: OwState, defId: string, x: number, y: number): OwUnit {
  const id = `t${s.nextId++}`;
  const d = unitDef({ defId } as OwUnit);
  const u: OwUnit = {
    id,
    owner: 'p1',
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
}

function apply(s: OwState, cmd: OwCommand, events: OwEvent[] = []): OwState {
  const r = applyOwCommand(s, cmd);
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
  events.push(...r.events);
  return r.state;
}

/** p1 ends its turn (standing orders walk), p2 passes; `check` sees p1's units after each walk. */
function turns(s: OwState, n: number, check: (s: OwState) => void, events: OwEvent[] = []): OwState {
  for (let i = 0; i < n; i++) {
    s = apply(s, { type: 'endTurn' }, events);
    check(s);
    s = apply(s, { type: 'endTurn' });
  }
  return s;
}

const mine = (s: OwState, ids: string[]) => ids.map((id) => s.units[id]!);

/** No two of these stand on each other (ground units). */
function apart(us: OwUnit[]) {
  for (const a of us)
    for (const b of us)
      if (a.id < b.id)
        expect(dist(a.pos, b.pos)).toBeGreaterThanOrEqual(unitDef(a).radius + unitDef(b).radius - 0.5);
}

describe('group orders', () => {
  it('Thralls sent together walk round the lake together and all get there, none on another', () => {
    const s0 = world('lake-heart', { p1: 'cinder', p2: 'skyhold' });
    // Eight Thralls west of the lake, sent to its east shore: the way round goes by the woods.
    const thralls = Array.from({ length: 8 }, (_, i) =>
      put(s0, 'cin-thrall', 200 + (i % 4) * 30, 560 + Math.floor(i / 4) * 30),
    );
    const ids = thralls.map((u) => u.id);
    const flag = { x: 1300, y: 600 };
    expect(inWater(s0.map, { x: 600, y: 600 })).toBe(true);
    let s = apply(s0, { type: 'groupOrder', unitIds: ids, to: flag });
    const spread = (us: OwUnit[]) => Math.max(...us.flatMap((a) => us.map((b) => dist(a.pos, b.pos))));
    s = turns(s, 12, (st) => {
      const us = mine(st, ids);
      apart(us);
      // Walking together: the group never strings out.
      expect(spread(us)).toBeLessThan(260);
    });
    const us = mine(s, ids);
    expect(us.every((u) => !u.order)).toBe(true);
    expect(us.every((u) => dist(u.pos, flag) < 160)).toBe(true);
    apart(us);
  });

  it('a group keeps to its slowest member', () => {
    const s0 = world('river-crossing', { p1: 'thornwild', p2: 'skyhold' });
    // Wolfkin are fast (260), Treewalkers slow (140): sent together, the Wolfkin wait for them.
    const wolf = put(s0, 'thorn-wolfkin', 200, 900);
    const tree = put(s0, 'thorn-treewalker', 240, 900);
    let s = apply(s0, { type: 'groupOrder', unitIds: [wolf.id, tree.id], to: { x: 1400, y: 900 } });
    // Unpaced, the Wolfkin would be some 360 ahead after three turns.
    const gap = (st: OwState) => st.units[wolf.id]!.pos.x - st.units[tree.id]!.pos.x;
    expect(gap(s)).toBeLessThan(180);
    s = turns(s, 3, (st) => expect(gap(st)).toBeLessThan(180));
    expect(s.units[tree.id]!.pos.x).toBeGreaterThan(240 + 3 * unitDef(tree).move * 0.6);
  });

  it('Spearmen form a line and Longbows a line behind, ordered one by one, passing through each other', () => {
    const s0 = world('river-crossing', { p1: 'skyhold', p2: 'cinder' });
    // A huddle: Longbows in front of the Spearmen, so each rank has to get past the other.
    const bows = [0, 1, 2].map((i) => put(s0, 'sky-longbow', 300, 700 + i * 30));
    const spears = [0, 1, 2, 3].map((i) => put(s0, 'sky-spearman', 260, 690 + i * 30));
    const line = (x: number, n: number) => Array.from({ length: n }, (_, i) => ({ x, y: 380 + i * 40 }));
    const spearSpots = line(620, 4);
    const bowSpots = line(560, 3).map((p) => ({ ...p, y: p.y + 20 }));
    for (const p of [...spearSpots, ...bowSpots])
      expect(inForest(s0.map, p) || inWater(s0.map, p)).toBe(false);
    let s = s0;
    // Back rank ordered first, to spots the front rank has to walk through to reach theirs.
    bows.forEach((u, i) => (s = apply(s, { type: 'order', unitId: u.id, to: bowSpots[i]! })));
    spears.forEach((u, i) => (s = apply(s, { type: 'order', unitId: u.id, to: spearSpots[i]! })));
    const ids = [...bows, ...spears].map((u) => u.id);
    s = turns(s, 4, (st) => apart(mine(st, ids)));
    bows.forEach((u, i) => expect(dist(s.units[u.id]!.pos, bowSpots[i]!)).toBeLessThan(1));
    spears.forEach((u, i) => expect(dist(s.units[u.id]!.pos, spearSpots[i]!)).toBeLessThan(1));
  });

  it('a unit ordered onto a friend who has settled there stops at the nearest free spot', () => {
    const s0 = world('river-crossing', { p1: 'skyhold', p2: 'cinder' });
    const sitter = put(s0, 'sky-spearman', 600, 400);
    const walker = put(s0, 'sky-spearman', 300, 800);
    let s = apply(s0, { type: 'order', unitId: walker.id, to: sitter.pos });
    s = turns(s, 4, () => {});
    const w = s.units[walker.id]!;
    expect(w.order).toBeUndefined();
    expect(dist(w.pos, sitter.pos)).toBeLessThan(80);
  });

  it('Thornwild sent to the other island take to the water from the shore, sail and land', () => {
    const s0 = world('twin-isles', { p1: 'thornwild', p2: 'skyhold' });
    const pack = [0, 1, 2].map((i) => put(s0, 'thorn-wolfkin', 300, 500 + i * 40));
    const ids = pack.map((u) => u.id);
    const flag = { x: 1250, y: 560 };
    const events: OwEvent[] = [];
    let s = apply(s0, { type: 'groupOrder', unitIds: ids, to: flag }, events);
    s = turns(s, 10, () => {}, events);
    expect(events.filter((e) => e.t === 'embarked')).toHaveLength(3);
    expect(events.filter((e) => e.t === 'landed')).toHaveLength(3);
    for (const u of mine(s, ids)) {
      expect(u.embarked).toBeFalsy();
      expect(u.order).toBeUndefined();
      expect(dist(u.pos, flag)).toBeLessThan(160);
    }
  });

  it('Skyhold walks onto its pier to embark, then sails over and lands', () => {
    const s0 = world('twin-isles', { p1: 'skyhold', p2: 'cinder' });
    s0.buildings.pier = {
      id: 'pier',
      owner: 'p1',
      defId: 'sky-bridge',
      pos: { x: 433, y: 600 },
      span: { a: { x: 387, y: 600 }, b: { x: 480, y: 600 } },
      hp: 20,
      remaining: 0,
      trainedThisTurn: false,
    };
    // Finished bridges are part of the map's ground (as when one is completed in play).
    s0.map.bridges = [
      ...(s0.map.bridges ?? []),
      { id: 'pier', a: { x: 387, y: 600 }, b: { x: 480, y: 600 }, halfWidth: 24 },
    ];
    const u = put(s0, 'sky-spearman', 250, 450);
    const flag = { x: 1250, y: 560 };
    const before = s0.mana.p1!;
    const events: OwEvent[] = [];
    let s = apply(s0, { type: 'order', unitId: u.id, to: flag }, events);
    s = turns(s, 10, () => {}, events);
    expect(events.some((e) => e.t === 'embarked')).toBe(true);
    expect(events.some((e) => e.t === 'landed')).toBe(true);
    const end = s.units[u.id]!;
    expect(end.order).toBeUndefined();
    expect(dist(end.pos, flag)).toBeLessThan(1);
    expect(s.mana.p1).toBe(before - 1);
  });
});
