import { describe, expect, it } from 'vitest';
import {
  applyHellCommand,
  applyOwCommand,
  attackableTargets,
  BUILDING_DEFS,
  calledCost,
  canTrainFrom,
  economyOf,
  costField,
  exactClearance,
  FACTIONS,
  newMatch,
  type OwState,
  type OwUnit,
  planBuild,
  RIVER_DELTA,
  spawnHexes,
  trainSpot,
  UNIT_DEFS,
  hexKey,
  fromSheet,
} from '../src/index.ts';

/** Sheet coordinates (maps are drawn at 2400 × 1600) as an x, y pair at real size. */
const xy = (x: number, y: number): [number, number] => {
  const p = fromSheet(x, y);
  return [p.x, p.y];
};

const put = (s: OwState, defId: string, owner: string, x: number, y: number, extra: Partial<OwUnit> = {}) => {
  const d = UNIT_DEFS[defId]!;
  const id = `t${s.nextId++}`;
  s.units[id] = {
    id,
    owner,
    defId,
    pos: { x, y },
    hp: d.hp,
    movesLeft: d.move,
    hasAttacked: false,
    movedThisTurn: false,
    fortified: false,
    ...extra,
  };
  return s.units[id]!;
};

const delta = () => newMatch({ seed: 'td', map: RIVER_DELTA, factions: { p1: 'tidecourt', p2: 'cinder' } });
const blank = () => {
  const s = delta().ow;
  s.units = {};
  s.buildings = {};
  return s;
};
const cellCost = (f: ReturnType<typeof costField>, p: { x: number; y: number }) =>
  f.cost[Math.floor(p.y / 20) * f.cols + Math.floor(p.x / 20)]!;

describe('water and movement domains', () => {
  it('ships stay in water, ground stays on land, amphibious goes anywhere', () => {
    const m = RIVER_DELTA;
    const lagoon = fromSheet(1200, 670);
    const land = fromSheet(300, 300);
    expect(exactClearance(m, lagoon, 'naval')).toBeGreaterThan(40);
    expect(exactClearance(m, lagoon, 'ground')).toBeLessThan(0);
    expect(exactClearance(m, lagoon, 'amphibious')).toBeGreaterThan(40);
    // The causeway between the two lagoons, where the rift is, is dry land.
    expect(exactClearance(m, m.rifts[0]!, 'ground')).toBeGreaterThan(30);
    expect(exactClearance(m, land, 'naval')).toBeLessThan(0);
  });

  it('the fords let armies cross but stop ships', () => {
    const q = (domain: 'naval' | 'ground', from: { x: number; y: number }) =>
      costField(RIVER_DELTA, {
        from,
        radius: 14,
        air: false,
        budget: 1e9,
        blockers: [],
        occupants: [],
        domain,
      });
    // Ground: from one base to the other.
    expect(cellCost(q('ground', RIVER_DELTA.starts[0]!), RIVER_DELTA.starts[1]!)).toBeLessThan(Infinity);
    // Ships: from the west inlet into the south lagoon and down its channel, but not over the
    // causeway into the north lagoon (the east inlet's), nor out to the north edge.
    const ships = q('naval', fromSheet(560, 1150));
    expect(cellCost(ships, fromSheet(1200, 930))).toBeLessThan(Infinity);
    expect(cellCost(ships, fromSheet(1200, 1100))).toBeLessThan(Infinity);
    expect(cellCost(ships, fromSheet(1840, 450))).toBe(Infinity);
    expect(cellCost(ships, fromSheet(1200, 60))).toBe(Infinity);
  });

  it('a Tide Queen wades across the lagoon; a Cinder Thrall cannot', () => {
    const s = blank();
    s.activePlayer = 'p1';
    const queen = put(s, 'tide-sovereign', 'p1', ...xy(1520, 670), { movesLeft: 600 });
    const r = applyOwCommand(s, { type: 'move', unitId: queen.id, to: fromSheet(1200, 670) });
    expect(r.ok).toBe(true);
    s.activePlayer = 'p2';
    const thrall = put(s, 'cin-thrall', 'p2', ...xy(1520, 670), { movesLeft: 600 });
    expect(applyOwCommand(s, { type: 'move', unitId: thrall.id, to: fromSheet(1200, 670) }).ok).toBe(false);
  });

  it('the Harbor must be built afloat, and launches leviathans onto the water', () => {
    const s = blank();
    s.activePlayer = 'p1';
    s.mana.p1 = 100;
    const shaper = put(s, 'tide-builder', 'p1', ...xy(590, 1080)); // wading in the west inlet
    expect(planBuild(s, shaper.id, 'tide-harbor', fromSheet(590, 1150))).toMatchObject({ ok: true });
    s.units[shaper.id]!.pos = fromSheet(300, 330);
    expect(planBuild(s, shaper.id, 'tide-harbor', fromSheet(320, 400))).toMatchObject({
      ok: false,
      error: 'must be built on open water',
    });
    s.mana.p1 = 100;
    s.units[shaper.id]!.pos = fromSheet(590, 1080);
    let r = applyOwCommand(s, {
      type: 'build',
      unitId: shaper.id,
      defId: 'tide-harbor',
      pos: fromSheet(590, 1150),
    });
    if (!r.ok) throw new Error(r.error);
    const harbor = Object.values(r.state.buildings)[0]!;
    expect(exactClearance(RIVER_DELTA, harbor.pos, 'naval')).toBeGreaterThanOrEqual(24);
    harbor.remaining = 0;
    const spot = trainSpot(r.state, harbor, 'tide-leviathan')!;
    expect(exactClearance(RIVER_DELTA, spot, 'naval')).toBeGreaterThanOrEqual(
      UNIT_DEFS['tide-leviathan']!.radius,
    );
    r = applyOwCommand(r.state, { type: 'train', buildingId: harbor.id, defId: 'tide-leviathan' });
    expect(r.ok).toBe(true);
  });
});

describe('Tide Temple', () => {
  it('is built afloat and trains its (amphibious) units straight onto the water', () => {
    let s = blank();
    s.activePlayer = 'p1';
    s.mana.p1 = 100;
    const shaper = put(s, 'tide-builder', 'p1', ...xy(590, 1080));
    expect(planBuild(s, shaper.id, 'tide-temple', fromSheet(300, 300))).toMatchObject({ ok: false });
    let r = applyOwCommand(s, {
      type: 'build',
      unitId: shaper.id,
      defId: 'tide-temple',
      pos: fromSheet(590, 1150),
    });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const temple = Object.values(s.buildings)[0]!;
    temple.remaining = 0;
    r = applyOwCommand(s, { type: 'train', buildingId: temple.id, defId: 'tide-priest' });
    if (!r.ok) throw new Error(r.error);
    expect(UNIT_DEFS['tide-priest']!.domain).toBe('amphibious');
  });
});

describe('Heal and Convert', () => {
  it('a Tide-Priest heals wounded friends nearby, capped at full HP', () => {
    const s = blank();
    s.activePlayer = 'p1';
    const priest = put(s, 'tide-priest', 'p1', ...xy(300, 300));
    const a = put(s, 'tide-reefguard', 'p1', ...xy(350, 300), { hp: 5 });
    const b = put(s, 'tide-reefguard', 'p1', ...xy(300, 360), { hp: 14 });
    const far = put(s, 'tide-reefguard', 'p1', ...xy(700, 300), { hp: 5 });
    const r = applyOwCommand(s, { type: 'heal', unitId: priest.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[a.id]!.hp).toBe(9);
    expect(r.state.units[b.id]!.hp).toBe(15);
    expect(r.state.units[far.id]!.hp).toBe(5);
    expect(applyOwCommand(r.state, { type: 'heal', unitId: priest.id }).ok).toBe(false);
  });

  it('a Siren converts a badly wounded enemy, but never a Sovereign', () => {
    const s = blank();
    s.activePlayer = 'p1';
    const siren = put(s, 'tide-siren', 'p1', ...xy(300, 300));
    const healthy = put(s, 'cin-brute', 'p2', ...xy(380, 300));
    expect(applyOwCommand(s, { type: 'convert', unitId: siren.id, targetId: healthy.id }).ok).toBe(false);
    const tyrant = put(s, 'cin-sovereign', 'p2', ...xy(300, 380), { hp: 1 });
    expect(applyOwCommand(s, { type: 'convert', unitId: siren.id, targetId: tyrant.id }).ok).toBe(false);
    s.units[healthy.id]!.hp = 4;
    const r = applyOwCommand(s, { type: 'convert', unitId: siren.id, targetId: healthy.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[healthy.id]!.owner).toBe('p1');
    expect(r.state.units[healthy.id]!.hasAttacked).toBe(true);
  });
});

describe('Cleansing (Tidecourt in Hell)', () => {
  it('cleanses an adjacent Husk with no Heat; other factions have to fight it', () => {
    const m = delta();
    const s = m.hell;
    s.husks.h1 = { id: 'h1', hex: { q: 1, r: 0 }, hp: 3 };
    s.units.w = {
      id: 'w',
      owner: 'p1',
      kind: 'warden',
      hex: { q: 0, r: 0 },
      hp: 4,
      movesLeft: 2,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    };
    const heatBefore = JSON.stringify(s.heat);
    const r = applyHellCommand(s, { type: 'cleanse', unitId: 'w', huskId: 'h1' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.husks.h1).toBeUndefined();
    expect(JSON.stringify(r.state.heat)).toBe(heatBefore);
    s.activePlayer = 'p2';
    s.units.w.owner = 'p2';
    expect(applyHellCommand(s, { type: 'cleanse', unitId: 'w', huskId: 'h1' }).ok).toBe(false);
  });

  it('Tidecourt Delvers make no Sin when they harvest (and wash 1 away); others add the yield', () => {
    const s = delta().hell;
    const wells = Object.values(s.map.wells).filter((w) => w.yield >= 2);
    const [a, b] = [wells[0]!, wells[1]!];
    const delver = (id: string, owner: string, hex: { q: number; r: number }) => ({
      id,
      owner,
      kind: 'delver' as const,
      hex,
      hp: 2,
      movesLeft: 1,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    });
    s.units = { d1: delver('d1', 'p1', a.hex), d2: delver('d2', 'p2', b.hex) };
    s.sin = { [hexKey(a.hex)]: 2 };
    s.demons = [];
    // Harvest happens in each player's upkeep: Red ends, Blue (Tidecourt) harvests; then the reverse.
    s.activePlayer = 'p2';
    let r = applyHellCommand(s, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.events.some((e) => e.t === 'harvested' && e.unitId === 'd1')).toBe(true);
    expect(r.state.sin[hexKey(a.hex)]).toBe(1);
    r = applyHellCommand(r.state, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.sin[hexKey(b.hex)]).toBe(b.yield);
  });

  it('the Cleansing trait belongs to Tidecourt only', () => {
    const m = delta();
    expect(FACTIONS.tidecourt!.hell.cleansing).toBe(true);
    let s = m.hell;
    const hex = spawnHexes(s)[0]!;
    const r = applyHellCommand(s, { type: 'spawn', kind: 'delver', hex });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(s.players.p1!.traits.cleansing).toBe(true);
    expect(s.players.p2!.traits.cleansing).toBe(false);
  });
});

describe('bridges', () => {
  // A narrow point on River Crossing's river (x≈1140–1270 at y≈560).
  const setup = () => {
    const m = newMatch({ seed: 'br', factions: { p1: 'concord', p2: 'cinder' } });
    const s = m.ow;
    s.units = {};
    s.buildings = {};
    s.activePlayer = 'p1';
    s.mana.p1 = 50;
    return s;
  };

  it('spans the river at its narrowest through the tap, bank to bank', () => {
    const s = setup();
    const mason = put(s, 'sky-builder', 'p1', ...xy(1080, 560));
    const plan = planBuild(s, mason.id, 'sky-bridge', fromSheet(1200, 560));
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.span!.a.x).toBeLessThan(fromSheet(1140, 0).x);
    expect(plan.span!.b.x).toBeGreaterThan(fromSheet(1270, 0).x);
    expect(Math.abs(plan.span!.a.y - plan.span!.b.y)).toBeLessThan(60);
    expect(planBuild(s, mason.id, 'sky-bridge', fromSheet(1000, 560))).toMatchObject({ ok: false });
  });

  it('once finished, armies cross it, ships cannot pass, and it falls easily, drowning those on it', () => {
    let s = setup();
    const mason = put(s, 'sky-builder', 'p1', ...xy(1080, 560));
    const spear = put(s, 'sky-spearman', 'p1', ...xy(1060, 640), { movesLeft: 400 });
    let r = applyOwCommand(s, {
      type: 'build',
      unitId: mason.id,
      defId: 'sky-bridge',
      pos: fromSheet(1200, 560),
    });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const bridgeId = Object.keys(s.buildings)[0]!;
    // Not walkable until finished.
    expect(applyOwCommand(s, { type: 'move', unitId: spear.id, to: fromSheet(1340, 560) }).ok).toBe(false);
    for (let i = 0; i < 2; i++) {
      r = applyOwCommand(s, { type: 'endTurn' });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.map.bridges).toHaveLength(1);
    s.units[spear.id]!.movesLeft = 400;
    r = applyOwCommand(s, { type: 'move', unitId: spear.id, to: fromSheet(1205, 560) });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(exactClearance(s.map, fromSheet(1200, 560), 'naval')).toBeLessThan(0);
    // The shared map constant is untouched.
    expect(newMatch({ seed: 'x' }).ow.map.bridges ?? []).toHaveLength(0);
    // An enemy catapult-equivalent knocks it down: 6 HP.
    s.activePlayer = 'p2';
    const brute = put(s, 'cin-brute', 'p2', ...xy(1390, 520));
    s.buildings[bridgeId]!.hp = 1;
    s.units[brute.id]!.pos = fromSheet(1330, 520);
    r = applyOwCommand(s, { type: 'attack', unitId: brute.id, targetId: bridgeId });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.buildings[bridgeId]).toBeUndefined();
    expect(r.state.map.bridges).toHaveLength(0);
    expect(r.state.units[spear.id]).toBeUndefined();
    expect(r.events).toContainEqual({ t: 'drowned', unitId: spear.id });
  });
});

describe('Fishing Boat', () => {
  it('a Coral-shaper launches one onto the water beside it; it feeds Hell while it sails and cannot attack', () => {
    const m = newMatch({ seed: 'fish', factions: { p1: 'tidecourt', p2: 'cinder' } });
    const s = m.ow;
    const hall = Object.values(s.buildings).find((b) => b.owner === 'p1')!;
    expect(BUILDING_DEFS[hall.defId]!.trains).not.toContain('tide-fishingBoat');
    const shaper = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'tide-builder')!;
    const before = economyOf(s, 'p1');
    s.mana.p1 = 20;
    expect(calledCost('tide-fishingBoat')).toBe(UNIT_DEFS['tide-fishingBoat']!.cost);
    expect(canTrainFrom(s, shaper.id, 'tide-fishingBoat')).toBeNull();
    const r = applyOwCommand(s, { type: 'trainFrom', unitId: shaper.id, defId: 'tide-fishingBoat' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.mana.p1).toBe(20 - UNIT_DEFS['tide-fishingBoat']!.cost);
    const boat = Object.values(r.state.units).find((u) => u.defId === 'tide-fishingBoat')!;
    expect(exactClearance(r.state.map, boat.pos, 'naval')).toBeGreaterThan(0);
    const after = economyOf(r.state, 'p1');
    expect(after.foodBonus).toBe(before.foodBonus + 0.5);
    expect(after.foodCap).toBe(before.foodCap + 1);
    const foe = put(r.state, 'cin-thrall', 'p2', boat.pos.x + 20, boat.pos.y);
    boat.movesLeft = 200;
    boat.hasAttacked = false;
    expect(attackableTargets({ ...r.state, activePlayer: 'p1' }, boat).some((t) => t.id === foe.id)).toBe(
      false,
    );
  });
});
