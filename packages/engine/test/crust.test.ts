import { describe, expect, it } from 'vitest';
import {
  applyOwCommand,
  buildingDef,
  findPath,
  inWater,
  moveQuery,
  newMatch,
  OW_MAPS,
  unitDef,
  type OwCommand,
  type OwEvent,
  type OwState,
  type OwUnit,
} from '../src/index.ts';

/** River Crossing with only the Sovereigns (kept far off), Cinder against Skyhold. */
function world(): OwState {
  const s = newMatch({
    seed: 'c',
    factions: { p1: 'cinder', p2: 'concord' },
    map: OW_MAPS['river-crossing']!,
  }).ow;
  s.units = Object.fromEntries(
    Object.values(s.units)
      .filter((u) => unitDef(u).sovereign)
      .map((u) => [u.id, u]),
  );
  s.buildings = {};
  return s;
}

function put(s: OwState, defId: string, x: number, y: number, owner = 'p1'): OwUnit {
  const id = `t${s.nextId++}`;
  const d = unitDef({ defId } as OwUnit);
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
}

function apply(s: OwState, cmd: OwCommand, events: OwEvent[] = []): OwState {
  const r = applyOwCommand(s, cmd);
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
  events.push(...r.events);
  return r.state;
}

const crusts = (s: OwState) => Object.values(s.buildings).filter((b) => buildingDef(b).role === 'crust');
// The river at y = 300 runs from about x = 760 to 840.
const WEST = { x: 735, y: 300 };
const EAST = { x: 865, y: 300 };

describe('Salamander lava crust', () => {
  it('the water it crosses hardens into crust others can walk (a short cut); none on land', () => {
    let s = world();
    const sal = put(s, 'cin-salamander', WEST.x, WEST.y);
    const thrall = put(s, 'cin-thrall', WEST.x - 30, WEST.y);
    // Before: the way over is the long way round, by the ford.
    const far = { x: EAST.x + 30, y: EAST.y };
    const around = findPath(s.map, { ...moveQuery(s, thrall, 1e9), occupants: [] }, far)!.cost;
    s = apply(s, { type: 'move', unitId: sal.id, to: EAST });
    const laid = crusts(s);
    expect(laid.length).toBeGreaterThan(0);
    for (const c of laid) expect(inWater(OW_MAPS['river-crossing']!, c.pos)).toBe(true);
    expect(laid.every((c) => c.owner === 'p1' && c.expires === 3)).toBe(true);
    const t = s.units[thrall.id]!;
    const over = findPath(s.map, { ...moveQuery(s, t, 1e9), occupants: [] }, far)!.cost;
    expect(over).toBeLessThan(around * 0.7);
    // A walk over dry land leaves nothing.
    const before = crusts(s).length;
    s.units[sal.id]!.movesLeft = 170;
    s = apply(s, { type: 'move', unitId: sal.id, to: { x: EAST.x + 100, y: EAST.y } });
    expect(crusts(s).length).toBe(before);
  });

  it('sinks at the start of its third owner turn after; whoever stands on it and cannot swim drowns', () => {
    let s = world();
    const sal = put(s, 'cin-salamander', WEST.x, WEST.y);
    s = apply(s, { type: 'move', unitId: sal.id, to: EAST });
    const mid = crusts(s).sort((a, b) => Math.abs(a.pos.x - 800) - Math.abs(b.pos.x - 800))[0]!;
    const foe = put(s, 'sky-spearman', mid.pos.x, mid.pos.y, 'p2');
    const events: OwEvent[] = [];
    for (let turn = 1; turn <= 3; turn++) {
      s = apply(s, { type: 'endTurn' }, events); // p1 ends: p2's turn
      expect(crusts(s).length, `still there in p2's turn ${turn}`).toBeGreaterThan(0);
      s = apply(s, { type: 'endTurn' }, events); // p2 ends: p1's turn begins
      if (turn < 3) expect(crusts(s).length).toBeGreaterThan(0);
    }
    expect(crusts(s)).toHaveLength(0);
    expect(s.map.bridges?.some((b) => b.id === mid.id)).toBeFalsy();
    expect(events.some((e) => e.t === 'crustSank')).toBe(true);
    expect(s.units[foe.id]).toBeUndefined();
    expect(events.some((e) => e.t === 'drowned' && e.unitId === foe.id)).toBe(true);
    // The Salamander swims: it's fine.
    expect(s.units[sal.id]).toBeDefined();
  });

  it('can be broken by an attack, and ships cannot pass it', () => {
    let s = world();
    const sal = put(s, 'cin-salamander', WEST.x, WEST.y);
    s = apply(s, { type: 'move', unitId: sal.id, to: EAST });
    // Skyhold's turn: a Spearman beside the crust breaks it.
    s = apply(s, { type: 'endTurn' });
    const sp = put(s, 'sky-spearman', WEST.x - 5, WEST.y, 'p2');
    const near = crusts(s).sort((a, b) => a.pos.x - b.pos.x)[0]!;
    s.units[sp.id]!.pos = { x: near.span!.a.x - 30, y: near.span!.a.y };
    s = apply(s, { type: 'attack', unitId: sp.id, targetId: near.id });
    expect(s.buildings[near.id]).toBeUndefined();
    expect(s.map.bridges?.some((b) => b.id === near.id)).toBeFalsy();
  });

  it('breaking a crust does not drown boats elsewhere on the water', () => {
    let s = world();
    const sal = put(s, 'cin-salamander', WEST.x, WEST.y);
    s = apply(s, { type: 'move', unitId: sal.id, to: EAST });
    const boat = put(s, 'cin-thrall', 800, 700);
    boat.embarked = true;
    s = apply(s, { type: 'endTurn' });
    const sp = put(s, 'sky-spearman', 0, 0, 'p2');
    const near = crusts(s).sort((a, b) => a.pos.x - b.pos.x)[0]!;
    s.units[sp.id]!.pos = { x: near.span!.a.x - 30, y: near.span!.a.y };
    s = apply(s, { type: 'attack', unitId: sp.id, targetId: near.id });
    expect(s.units[boat.id]).toBeDefined();
  });
});
