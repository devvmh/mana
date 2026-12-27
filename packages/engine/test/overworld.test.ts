import { describe, expect, it } from 'vitest';
import {
  inForest,
  BRIDGE_MAX_SPAN,
  fromSheet,
  inWater,
  newMatchOverworld,
  canScorch,
  BURN_RADIUS,
  BURN_RADIUS_SPREAD,
  BURN_SCATTER,
  BUILDING_DEFS,
  OW_MAPS,
  siteNeeds,
  UNIT_DEFS,
  BEACH_WIDTH,
  exactClearance,
  FREE_GAIT,
  gaitOf,
  onBeach,
  terrainMult,
  applyOwCommand,
  attackableTargets,
  CELL,
  costField,
  damage,
  findPath,
  type OwCommand,
  type OwState,
  type OwUnit,
  moveQuery,
  newSkirmish,
  pathCost,
  previewAttack,
  reachOutline,
  RIVER_CROSSING,
  targetOf,
  unitDef,
} from '../src/index.ts';

function blank(): OwState {
  const s = newSkirmish({ seed: 'ow' });
  s.units = {};
  return s;
}

function put(s: OwState, defId: string, owner: string, x: number, y: number, extra: Partial<OwUnit> = {}) {
  const id = `t${s.nextId++}`;
  const d = unitDef({ defId } as OwUnit);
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
}

function run(s: OwState, ...cmds: OwCommand[]) {
  let state = s;
  const events = [];
  for (const cmd of cmds) {
    const r = applyOwCommand(state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

describe('skirmish setup', () => {
  it('gives both seats a mirrored army with a sovereign', () => {
    const s = newSkirmish({ seed: 'x' });
    const p1 = Object.values(s.units).filter((u) => u.owner === 'p1');
    const p2 = Object.values(s.units).filter((u) => u.owner === 'p2');
    expect(p1.length).toBe(p2.length);
    expect(p1.filter((u) => unitDef(u).sovereign)).toHaveLength(1);
    for (const u of Object.values(s.units)) {
      expect(findPath(s.map, { ...moveQuery(s, u), budget: 1 }, u.pos)).not.toBeNull();
    }
  });
});

describe('pathfinding', () => {
  it('goes straight across open ground', () => {
    const s = blank();
    const u = put(s, 'footman', 'p1', 200, 200);
    const r = findPath(s.map, moveQuery(s, u), { x: 350, y: 200 });
    expect(r?.path).toHaveLength(2);
    expect(r?.cost).toBeCloseTo(150, 0);
  });

  it('routes ground units around the river through a ford, and fliers straight over', () => {
    const s = blank();
    const foot = put(s, 'footman', 'p1', 1080, 800, { movesLeft: 2000 });
    const r = findPath(s.map, moveQuery(s, foot), { x: 1330, y: 500 });
    expect(r).not.toBeNull();
    expect(r!.path.length).toBeGreaterThan(2);
    const gry = put(s, 'gryphon', 'p1', 1080, 500);
    const air = findPath(s.map, moveQuery(s, gry), { x: 1330, y: 500 });
    expect(air?.path).toHaveLength(2);
  });

  it('refuses destinations in water, out of budget, or on top of a unit', () => {
    const s = blank();
    const u = put(s, 'footman', 'p1', 1000, 500);
    put(s, 'footman', 'p1', 1050, 400);
    const q = moveQuery(s, u);
    expect(findPath(s.map, q, { x: 1200, y: 500 })).toBeNull();
    expect(findPath(s.map, q, { x: 1000, y: 1400 })).toBeNull();
    expect(findPath(s.map, q, { x: 1052, y: 402 })).toBeNull();
  });

  it('charges double inside forests', () => {
    const forestRow = [fromSheet(650, 350), fromSheet(800, 350)];
    expect(pathCost(RIVER_CROSSING, forestRow, false)).toBeCloseTo(200, -1);
    expect(pathCost(RIVER_CROSSING, forestRow, true)).toBeCloseTo(100, 0);
  });

  it('produces a reach outline', () => {
    const s = blank();
    const u = put(s, 'footman', 'p1', 400, 400);
    const field = costField(s.map, moveQuery(s, u));
    expect(reachOutline(field, u.movesLeft).length).toBeGreaterThan(20);
    // Regression: diagonal cells must be expanded too (float32 costs once made the area a "+").
    const c = Math.floor(400 / CELL) + 4;
    const diag = field.cost[c * field.cols + c]!;
    expect(diag).toBeLessThan(4 * CELL * Math.SQRT2 + CELL);
  });
});

describe('combat', () => {
  it('uses the damage table, fortify and retaliation', () => {
    const s = blank();
    const a = put(s, 'footman', 'p1', 400, 400);
    const b = put(s, 'footman', 'p2', 425, 400);
    expect(damage(a, targetOf(s, b.id)!)).toBe(4);
    b.fortified = true;
    expect(damage(a, targetOf(s, b.id)!)).toBe(3);
    const p = previewAttack(s, a, b.id)!;
    expect(p.retaliation).toBe(2);
    const { state } = run(s, { type: 'attack', unitId: a.id, targetId: b.id });
    expect(state.units[b.id]!.hp).toBe(11);
    expect(state.units[a.id]!.hp).toBe(12);
    expect(state.units[a.id]!.movesLeft).toBe(0);
  });

  it('melee cannot hit fliers; stiff units never retaliate', () => {
    const s = blank();
    const foot = put(s, 'footman', 'p1', 400, 400);
    put(s, 'gryphon', 'p2', 425, 400);
    expect(attackableTargets(s, foot)).toHaveLength(0);
    const arch = put(s, 'archer', 'p1', 600, 600);
    const cat = put(s, 'catapult', 'p2', 700, 600);
    expect(previewAttack(s, arch, cat.id)!.retaliation).toBe(0);
  });

  it('dash keeps movement, escape grants a half move', () => {
    const s = blank();
    const rider = put(s, 'rider', 'p1', 400, 400);
    put(s, 'archer', 'p2', 425, 400);
    const after = run(s, { type: 'attack', unitId: rider.id, targetId: Object.keys(s.units)[1]! }).state;
    expect(after.units[rider.id]!.movesLeft).toBe(300);
    const s2 = blank();
    const g = put(s2, 'gryphon', 'p1', 400, 400);
    const t = put(s2, 'footman', 'p2', 425, 400);
    expect(run(s2, { type: 'attack', unitId: g.id, targetId: t.id }).state.units[g.id]!.movesLeft).toBe(170);
  });

  it('splash damages enemies near the target', () => {
    const s = blank();
    const cat = put(s, 'catapult', 'p1', 300, 800);
    const t1 = put(s, 'footman', 'p2', 600, 800);
    const t2 = put(s, 'footman', 'p2', 630, 830);
    const { state, events } = run(s, { type: 'attack', unitId: cat.id, targetId: t1.id });
    expect(events.some((e) => e.t === 'splashed')).toBe(true);
    expect(state.units[t2.id]!.hp).toBeLessThan(14);
  });

  it('killing the sovereign ends the game', () => {
    const s = blank();
    const a = put(s, 'catapult', 'p1', 300, 800);
    put(s, 'sovereign', 'p2', 600, 800, { hp: 3 });
    put(s, 'sovereign', 'p1', 200, 200);
    const sov = Object.values(s.units).find((u) => u.owner === 'p2')!;
    const { state, events } = run(s, { type: 'attack', unitId: a.id, targetId: sov.id });
    expect(state.status).toBe('ended');
    expect(state.winner).toBe('p1');
    expect(events.some((e) => e.t === 'gameEnded')).toBe(true);
  });
});

describe('turns', () => {
  it('alternates players, refreshes moves and fortifies units that held still', () => {
    const s = blank();
    const a = put(s, 'footman', 'p1', 400, 400);
    const b = put(s, 'footman', 'p1', 400, 600);
    let { state } = run(s, { type: 'move', unitId: a.id, to: { x: 450, y: 400 } }, { type: 'endTurn' });
    expect(state.activePlayer).toBe('p2');
    expect(state.units[a.id]!.fortified).toBe(false);
    expect(state.units[b.id]!.fortified).toBe(true);
    expect(applyOwCommand(state, { type: 'move', unitId: a.id, to: { x: 460, y: 400 } }).ok).toBe(false);
    ({ state } = run(state, { type: 'endTurn' }));
    expect(state.turn).toBe(2);
    expect(state.units[a.id]!.movesLeft).toBe(180);
  });
});

describe('closing to melee', () => {
  // A Wolfkin (melee, range 6) with another enemy standing in the straight line to its target,
  // so moves fall back to the nav grid.
  const setup = () => {
    const s = blank();
    s.activePlayer = 'p1';
    const wolf = put(s, 'thorn-wolfkin', 'p1', 860, 800);
    const foe = put(s, 'sky-spearman', 'p2', 1040, 800);
    put(s, 'sky-spearman', 'p2', 950, 800);
    return { s, wolf, foe };
  };

  it('can end a path touching an enemy, even when the path has to bend (regression)', () => {
    const { s, wolf, foe } = setup();
    const r = unitDef(wolf).radius + unitDef(foe).radius + 3;
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const to = { x: Math.round(foe.pos.x + r * Math.cos(a)), y: Math.round(foe.pos.y + r * Math.sin(a)) };
      expect(findPath(s.map, moveQuery(s, wolf), to), `angle ${k}`).not.toBeNull();
    }
  });

  it('moveAttack steps into range and strikes in one command', () => {
    const { s, wolf, foe } = setup();
    expect(attackableTargets(s, wolf)).toHaveLength(0);
    const { state, events } = run(s, { type: 'moveAttack', unitId: wolf.id, targetId: foe.id });
    expect(events.map((e) => e.t)).toEqual(expect.arrayContaining(['moved', 'attacked']));
    expect(state.units[foe.id]?.hp ?? 0).toBeLessThan(foe.hp);
    expect(state.version).toBe(s.version + 1);
  });

  it('moveAttack refuses (and changes nothing) when the target is out of reach this turn', () => {
    const { s, wolf } = setup();
    const far = put(s, 'sky-spearman', 'p2', 1500, 300);
    const r = applyOwCommand(s, { type: 'moveAttack', unitId: wolf.id, targetId: far.id });
    expect(r.ok).toBe(false);
    expect(s.units[wolf.id]!.pos).toEqual({ x: 860, y: 800 });
  });
});

describe('standing move orders (multi-turn)', () => {
  const setup = () => {
    const s = blank();
    s.activePlayer = 'p1';
    const u = put(s, 'thorn-wolfkin', 'p1', 300, 800);
    return { s, u };
  };

  it('walk on at the end of each turn until they arrive, then clear', () => {
    const { s, u } = setup();
    const to = { x: 300 + 3 * unitDef(u).move, y: 800 };
    let { state } = run(s, { type: 'order', unitId: u.id, to });
    expect(state.units[u.id]!.order).toEqual(to);
    expect(state.units[u.id]!.pos).toEqual({ x: 300, y: 800 }); // nothing moves until the turn ends
    let arrived = false;
    for (let turn = 0; turn < 8 && !arrived; turn++) {
      const before = state.units[u.id]!.pos.x;
      const r = run(state, { type: 'endTurn' }, { type: 'endTurn' }); // p1's end, then p2's
      state = r.state;
      arrived = r.events.some((e) => e.t === 'orderDone' && e.unitId === u.id);
      if (!arrived) expect(state.units[u.id]!.pos.x).toBeGreaterThan(before);
    }
    expect(arrived).toBe(true);
    expect(state.units[u.id]!.pos).toEqual(to);
    expect(state.units[u.id]!.order).toBeUndefined();
  });

  it('can be cancelled, and moving by hand replaces them', () => {
    const { s, u } = setup();
    const to = { x: 1100, y: 800 };
    let { state } = run(s, { type: 'order', unitId: u.id, to }, { type: 'cancelOrder', unitId: u.id });
    expect(state.units[u.id]!.order).toBeUndefined();
    state = run(
      state,
      { type: 'order', unitId: u.id, to },
      { type: 'move', unitId: u.id, to: { x: 340, y: 800 } },
    ).state;
    expect(state.units[u.id]!.order).toBeUndefined();
    const r = run(state, { type: 'endTurn' });
    expect(r.state.units[u.id]!.pos).toEqual({ x: 340, y: 800 });
  });

  it('walk in the order they were given, so a column ordered front first does not jam', () => {
    const s = blank();
    s.activePlayer = 'p1';
    // Rear unit created first: by id it would walk first and bump into the front one.
    const rear = put(s, 'thorn-wolfkin', 'p1', 300, 800);
    const front = put(s, 'thorn-wolfkin', 'p1', 340, 800);
    const far = { x: 300 + 3 * unitDef(rear).move, y: 800 };
    const { state } = run(
      s,
      { type: 'order', unitId: front.id, to: { x: far.x + 40, y: 800 } },
      { type: 'order', unitId: rear.id, to: far },
    );
    const r = run(state, { type: 'endTurn' });
    const moved = r.events.filter((e) => e.t === 'moved').map((e) => (e as { unitId: string }).unitId);
    expect(moved).toEqual([front.id, rear.id]);
    // Both made a full turn's walk: nobody was left boxed in.
    expect(r.state.units[front.id]!.pos.x).toBeGreaterThan(340 + unitDef(front).move * 0.8);
    expect(r.state.units[rear.id]!.pos.x).toBeGreaterThan(300 + unitDef(rear).move * 0.8);
  });

  it('refuses a destination there is no way to reach', () => {
    const { s, u } = setup();
    const r = applyOwCommand(s, { type: 'order', unitId: u.id, to: { x: -50, y: 800 } });
    expect(r.ok).toBe(false);
  });
});

describe('terrain speed', () => {
  const lake = RIVER_CROSSING.terrain.find((t) => t.kind === 'water')!;
  const forest = RIVER_CROSSING.terrain.find((t) => t.kind === 'forest')!;
  const centre = (pts: { x: number; y: number }[]) => ({
    x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
    y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
  });

  it('forests cost double unless the gait strides them; bulky units are kept out', () => {
    const c = centre(forest.points);
    const row = [
      { x: c.x - 10, y: c.y },
      { x: c.x + 10, y: c.y },
    ];
    expect(pathCost(RIVER_CROSSING, row, false)).toBeCloseTo(40, 0);
    expect(pathCost(RIVER_CROSSING, row, false, gaitOf(UNIT_DEFS['thorn-wolfkin']!))).toBeCloseTo(20, 0);
    expect(UNIT_DEFS['cin-brute']!.bulky).toBe(true);
    expect(exactClearance(RIVER_CROSSING, c, 'ground', gaitOf(UNIT_DEFS['cin-brute']!))).toBeLessThan(0);
    expect(exactClearance(RIVER_CROSSING, c, 'ground')).toBeGreaterThan(0);
  });

  it('beaches cost half again, except for Tidecourt', () => {
    // A point just outside the first lake.
    const c = centre(lake.points);
    let p = { ...c };
    for (let x = c.x; x < RIVER_CROSSING.width; x += 2) {
      p = { x, y: c.y };
      if (exactClearance(RIVER_CROSSING, p, 'ground') > 10) break;
    }
    expect(onBeach(RIVER_CROSSING, p)).toBe(true);
    expect(onBeach(RIVER_CROSSING, { x: p.x + BEACH_WIDTH + 30, y: p.y })).toBe(
      exactClearance(RIVER_CROSSING, { x: p.x + BEACH_WIDTH + 30, y: p.y }, 'ground') < BEACH_WIDTH,
    );
    const mult = (g = FREE_GAIT) => terrainMult(RIVER_CROSSING, p, g);
    expect(mult()).toBe(1.5);
    expect(mult(gaitOf(UNIT_DEFS['tide-reefguard']!))).toBe(1);
    expect(mult(gaitOf(UNIT_DEFS['sky-spearman']!))).toBe(1.5);
  });
});

describe('granary siting', () => {
  const granary = BUILDING_DEFS['sky-granary']!;

  it('needs a lake and a forest close by', () => {
    expect(granary.nearWater).toBeGreaterThan(0);
    expect(granary.nearForest).toBeGreaterThan(0);
    // The map corner is far from everything.
    expect(siteNeeds(RIVER_CROSSING, granary, { x: 40, y: 40 })).toMatch(/needs/);
  });

  it('every map with water has granary sites on both halves, within reach of each start', () => {
    // Dry Highlands has no water, so no Granaries: food comes from gates (and foraging) alone.
    for (const map of Object.values(OW_MAPS).filter((m) => m.terrain.some((t) => t.kind === 'water'))) {
      for (const start of map.starts) {
        let found = false;
        for (let x = 40; x < map.width && !found; x += 20)
          for (let y = 40; y < map.height && !found; y += 20) {
            const p = { x, y };
            if (Math.hypot(x - start.x, y - start.y) > 900) continue;
            if (exactClearance(map, p, 'ground') < granary.radius) continue;
            if (siteNeeds(map, granary, p) === null) found = true;
          }
        expect(found, `${map.id} start ${start.x},${start.y}`).toBe(true);
      }
    }
  });
});

describe('Pyromancer fire', () => {
  const setup = () => {
    const s = newMatchOverworld({ seed: 'fire', factions: { p1: 'cinder', p2: 'thornwild' } }) as OwState;
    const pyro = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'cin-builder')!;
    pyro.defId = 'cin-pyromancer';
    pyro.hp = UNIT_DEFS['cin-pyromancer']!.hp;
    s.activePlayer = 'p1';
    return { s, pyro };
  };

  it('sets open ground alight within range, using its attack', () => {
    const { s, pyro } = setup();
    const near = { x: pyro.pos.x + 150, y: pyro.pos.y };
    expect(canScorch(s, pyro, { x: s.map.width / 2, y: pyro.pos.y + 300 })).toBe('out of range');
    const r = applyOwCommand(s, { type: 'scorch', unitId: pyro.id, pos: near });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Fire is unruly: it lands near the aim point, at a radius of its own.
    const fire = r.state.burns.find((b) => b.owner === 'p1')!;
    expect(Math.hypot(fire.pos.x - near.x, fire.pos.y - near.y)).toBeLessThanOrEqual(BURN_SCATTER + 1);
    expect(Math.abs(fire.r - BURN_RADIUS)).toBeLessThanOrEqual(BURN_RADIUS_SPREAD);
    expect(r.state.units[pyro.id]!.hasAttacked).toBe(true);
    expect(canScorch(r.state, r.state.units[pyro.id]!, near)).toBe('already attacked this turn');
  });

  it('does double to Treewalkers, and bridges have 2 HP', () => {
    const { s, pyro } = setup();
    const tree = Object.values(s.units).find((u) => u.defId === 'thorn-treewalker')!;
    const t = targetOf(s, tree.id)!;
    expect(t.flammable).toBe(true);
    const plain = { ...t, flammable: false, guard: 0 };
    expect(damage(pyro, { ...t, guard: 0 })).toBe(2 * damage(pyro, plain));
    for (const id of ['sky-bridge', 'cin-bridge', 'tide-bridge'])
      if (BUILDING_DEFS[id]) expect(BUILDING_DEFS[id]!.hp).toBe(2);
  });
});

describe('Tidecourt in the water', () => {
  it('swims at double speed; others (and land) are unchanged', () => {
    const lake = RIVER_CROSSING.terrain.find((t) => t.kind === 'water')!;
    const c = {
      x: lake.points.reduce((a, p) => a + p.x, 0) / lake.points.length,
      y: lake.points.reduce((a, p) => a + p.y, 0) / lake.points.length,
    };
    const tide = gaitOf(UNIT_DEFS['tide-reefguard']!);
    expect(terrainMult(RIVER_CROSSING, c, tide)).toBe(0.5);
    expect(terrainMult(RIVER_CROSSING, c, gaitOf(UNIT_DEFS['thorn-thresher']!))).toBe(1);
    expect(terrainMult(RIVER_CROSSING, { x: 300, y: 300 }, tide)).toBe(1);
    const row = [
      { x: c.x - 10, y: c.y },
      { x: c.x + 10, y: c.y },
    ];
    expect(pathCost(RIVER_CROSSING, row, false, tide, 'amphibious')).toBeCloseTo(10, 0);
  });
});

describe('holes in terrain', () => {
  it('land cuts islands out of water, and clearings cut glades out of forest', () => {
    const isles = OW_MAPS['twin-isles']!;
    const start = isles.starts[0]!;
    expect(inWater(isles, start)).toBe(false);
    expect(exactClearance(isles, start, 'ground')).toBeGreaterThan(80);
    expect(exactClearance(isles, start, 'naval')).toBeLessThan(0);
    expect(inWater(isles, { x: 800, y: 40 })).toBe(true);
    expect(exactClearance(isles, { x: 800, y: 40 }, 'naval')).toBeGreaterThan(20);
    // The one rift sits on a rock in the middle, with room for a Rift Stone, and the open water
    // between island and rock is wider than any bridge.
    const mid = { x: isles.width / 2, y: isles.height / 2 };
    expect(isles.rifts).toEqual([mid]);
    expect(exactClearance(isles, mid, 'ground')).toBeGreaterThan(30);
    let sea = 0;
    for (let x = mid.x - 10; inWater(isles, { x, y: mid.y }) || sea === 0; x--)
      if (inWater(isles, { x, y: mid.y })) sea++;
    expect(sea).toBeGreaterThan(BRIDGE_MAX_SPAN);
    expect(exactClearance(isles, { x: mid.x - 150, y: mid.y }, 'naval')).toBeGreaterThan(60);

    const wood = OW_MAPS.deepwood!;
    expect(inForest(wood, wood.starts[0]!)).toBe(false);
    expect(inForest(wood, { x: 60, y: 60 })).toBe(true);
    // A Brute (bulky) can stand in a glade but not in the trees.
    expect(exactClearance(wood, wood.starts[0]!, 'ground', { stride: [], bulky: true })).toBeGreaterThan(50);
    expect(exactClearance(wood, { x: 60, y: 60 }, 'ground', { stride: [], bulky: true })).toBeLessThan(0);
    // The lake in a glade is still water.
    const lake = wood.terrain.find((t) => t.kind === 'water')!.points;
    const c = {
      x: lake.reduce((a, p) => a + p.x, 0) / lake.length,
      y: lake.reduce((a, p) => a + p.y, 0) / lake.length,
    };
    expect(inWater(wood, c)).toBe(true);
  });

  it('every map is point-symmetric, with starts on nav-cell centres', () => {
    for (const map of Object.values(OW_MAPS)) {
      const [a, b] = map.starts;
      expect(b, map.id).toEqual({ x: map.width - a!.x, y: map.height - a!.y });
      expect((a!.x - 10) % 20, map.id).toBe(0);
      expect((a!.y - 10) % 20, map.id).toBe(0);
      for (let x = 30; x < map.width; x += 170)
        for (let y = 30; y < map.height; y += 130) {
          const m = { x: map.width - x, y: map.height - y };
          expect(inWater(map, { x, y }), `${map.id} ${x},${y}`).toBe(inWater(map, m));
          expect(inForest(map, { x, y }), `${map.id} ${x},${y}`).toBe(inForest(map, m));
        }
    }
  });
});
