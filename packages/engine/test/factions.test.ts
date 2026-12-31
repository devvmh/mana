import { describe, expect, it } from 'vitest';
import {
  attackableTargets,
  canHit,
  targetOf,
  damage,
  friendsInFire,
  applyHellCommand,
  applyOwCommand,
  BRIDGE_HALF_WIDTH,
  FIRE_SHORE,
  firesAt,
  planMove,
  terrainDist,
  WADE,
  buildableBy,
  HALL_REBUILD,
  previewAttack,
  CINDER,
  CONCORD,
  FACTIONS,
  type HellUnit,
  hexKey,
  loadFaction,
  newMatch,
  type OwState,
  type OwUnit,
  planBuild,
  spawnHexes,
  unitAttraction,
  UNIT_DEFS,
} from '../src/index.ts';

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

const match = () => newMatch({ seed: 'fx', factions: { p1: 'concord', p2: 'cinder' } });

describe('faction data', () => {
  it('loads the built-in factions through the same validator a mod would use', () => {
    expect(FACTIONS.concord!.name).toBe('Skyhold Concord');
    expect(FACTIONS.cinder!.hell.hellsworn).toBe(true);
    expect(Object.keys(FACTIONS.concord!.units)).toContain('sky-gryphon');
  });

  it('rejects broken faction data with every problem listed', () => {
    const bad = JSON.parse(JSON.stringify(CONCORD)) as typeof CONCORD;
    bad.buildings![0] = { ...bad.buildings![0]!, trains: ['nope'] };
    bad.units = bad.units.map((u) => ({ ...u, sovereign: true }));
    expect(() => loadFaction(bad)).toThrow(/trains unknown unit nope.*|exactly one sovereign/);
    expect(() => loadFaction({ ...CINDER, schema: 2 })).toThrow();
  });
});

describe('asymmetric matches', () => {
  it('each side starts with its own hall and army', () => {
    const s = match();
    const defs = (p: string) =>
      Object.values(s.ow.units)
        .filter((u) => u.owner === p)
        .map((u) => u.defId);
    expect(defs('p1')).toContain('sky-sovereign');
    expect(defs('p2')).toContain('cin-sovereign');
    expect(
      Object.values(s.ow.buildings)
        .map((b) => b.defId)
        .sort(),
    ).toEqual(['cin-hall', 'sky-hall']);
    expect(s.ow.factions).toEqual({ p1: 'concord', p2: 'cinder' });
  });

  it("can't build the other faction's buildings", () => {
    const s = match();
    s.ow.mana.p1 = 100; // starting mana is small now: the army is the start
    const b = Object.values(s.ow.units).find((u) => u.defId === 'sky-builder')!;
    const site = { x: b.pos.x - 80, y: b.pos.y - 20 };
    expect(planBuild(s.ow, b.id, 'sky-barracks', site).ok).toBe(true);
    expect(planBuild(s.ow, b.id, 'cin-forge', site)).toMatchObject({ ok: false });
  });

  it('Light-footed: Concord delvers move 2 in Hell', () => {
    let s = match().hell;
    const hex = spawnHexes(s)[0]!;
    const r = applyHellCommand(s, { type: 'spawn', kind: 'delver', hex });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(Object.values(s.units)[0]!.movesLeft).toBe(2);
  });

  it('Hellsworn: Cinder units draw half attraction while unhurt, double while Bloodied', () => {
    const s = match().hell;
    const mk = (owner: string, id: string): HellUnit => ({
      id,
      owner,
      kind: 'delver',
      hex: { q: 0, r: 5 },
      hp: 2,
      movesLeft: 1,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
      stirred: true,
    });
    s.heat[hexKey({ q: 0, r: 5 })] = 3;
    expect(unitAttraction(s, mk('p1', 'a'))).toBe(4);
    expect(unitAttraction(s, mk('p2', 'b'))).toBe(2);
    expect(unitAttraction(s, { ...mk('p2', 'c'), bloodiedUntil: 99 })).toBe(12); // (1 + 2 + 3) × 2
  });

  it('Offering: a Cinder warden burns itself to put Heat on a hex within 3', () => {
    const s = match().hell;
    s.activePlayer = 'p2';
    s.units.w = {
      id: 'w',
      owner: 'p2',
      kind: 'warden',
      hex: { q: 3, r: 0 },
      hp: 4,
      movesLeft: 2,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    };
    expect(applyHellCommand(s, { type: 'offering', unitId: 'w', hex: { q: -3, r: 0 } }).ok).toBe(false);
    const r = applyHellCommand(s, { type: 'offering', unitId: 'w', hex: { q: 1, r: 1 } });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units.w).toBeUndefined();
    expect(r.state.heat[hexKey({ q: 1, r: 1 })]).toBe(5);
    // Concord has no Offering.
    s.activePlayer = 'p1';
    s.units.w2 = { ...s.units.w, id: 'w2', owner: 'p1' };
    expect(applyHellCommand(s, { type: 'offering', unitId: 'w2', hex: { q: 1, r: 1 } }).ok).toBe(false);
  });
});

describe('new keywords', () => {
  const blank = () => {
    const s = match().ow;
    s.units = {};
    s.buildings = {};
    return s;
  };

  it('Ambush: imps take no retaliation', () => {
    const s = blank();
    s.activePlayer = 'p2';
    const imp = put(s, 'cin-imp', 'p2', 400, 400);
    const bow = put(s, 'sky-longbow', 'p1', 425, 400);
    const r = applyOwCommand(s, { type: 'attack', unitId: imp.id, targetId: bow.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[imp.id]!.hp).toBe(UNIT_DEFS['cin-imp']!.hp);
  });

  it('Swarm: a strike back at a Thrall deals at most 1, so it survives the counter-blow', () => {
    const s = blank();
    s.activePlayer = 'p2';
    const thrall = put(s, 'cin-thrall', 'p2', 400, 400);
    const spear = put(s, 'sky-spearman', 'p1', 425, 400);
    const p = previewAttack(s, thrall, spear.id)!;
    expect(p.retaliation).toBe(1);
    expect(p.attackerDies).toBe(false);
    const r = applyOwCommand(s, { type: 'attack', unitId: thrall.id, targetId: spear.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[thrall.id]!.hp).toBe(UNIT_DEFS['cin-thrall']!.hp - 1);
  });

  it('a Sovereign rebuilds a destroyed Hall; Builders cannot, and nobody can while one stands', () => {
    const m = newMatch({ seed: 'hall', factions: { p1: 'concord', p2: 'cinder' } });
    const s = m.ow;
    const sov = Object.values(s.units).find((u) => u.owner === 'p1' && UNIT_DEFS[u.defId]!.sovereign)!;
    const builder = Object.values(s.units).find((u) => u.owner === 'p1' && UNIT_DEFS[u.defId]!.builder)!;
    const hall = Object.values(s.buildings).find((b) => b.owner === 'p1')!;
    const at = { x: sov.pos.x, y: sov.pos.y - 90 };
    expect(buildableBy(s, sov)).toEqual([]);
    expect(planBuild(s, sov.id, 'sky-hall', at).ok).toBe(false);
    delete s.buildings[hall.id];
    s.mana.p1 = 20;
    expect(buildableBy(s, sov).map((d) => d.id)).toEqual(['sky-hall']);
    expect(buildableBy(s, builder).some((d) => d.id === 'sky-hall')).toBe(false);
    const spots = [50, 70, 90].flatMap((r) =>
      Array.from({ length: 12 }, (_, k) => ({
        x: Math.round(sov.pos.x + r * Math.cos((k * Math.PI) / 6)),
        y: Math.round(sov.pos.y + r * Math.sin((k * Math.PI) / 6)),
      })),
    );
    const spot = spots.find((p) => planBuild(s, sov.id, 'sky-hall', p).ok)!;
    expect(spot).toBeDefined();
    const r = applyOwCommand(s, { type: 'build', unitId: sov.id, defId: 'sky-hall', pos: spot });
    if (!r.ok) throw new Error(r.error);
    const rebuilt = Object.values(r.state.buildings).find((b) => b.owner === 'p1' && b.defId === 'sky-hall')!;
    expect(rebuilt.remaining).toBe(HALL_REBUILD.turns);
    expect(r.state.mana.p1).toBe(20 - HALL_REBUILD.cost);
  });

  it('Persist: a kill earns another attack', () => {
    const s = blank();
    s.activePlayer = 'p2';
    const thrall = put(s, 'cin-thrall', 'p2', 400, 400);
    const a = put(s, 'sky-longbow', 'p1', 425, 400, { hp: 1 });
    const b = put(s, 'sky-longbow', 'p1', 400, 425);
    let r = applyOwCommand(s, { type: 'attack', unitId: thrall.id, targetId: a.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[thrall.id]!.hasAttacked).toBe(false);
    r = applyOwCommand(r.state, { type: 'attack', unitId: thrall.id, targetId: b.id });
    expect(r.ok).toBe(true);
  });

  it('Burn: fire burns its own side too, and the warning sees it coming', () => {
    let s = blank();
    s.activePlayer = 'p2';
    const pyro = put(s, 'cin-pyromancer', 'p2', 400, 400);
    const spear = put(s, 'sky-spearman', 'p1', 600, 400);
    const thrall = put(s, 'cin-thrall', 'p2', 600, 430); // fighting beside the target
    expect(friendsInFire(s, 'p2', spear.pos, pyro.id).map((u) => u.id)).toEqual([thrall.id]);
    let r = applyOwCommand(s, { type: 'attack', unitId: pyro.id, targetId: spear.id });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const fire = s.burns[0]!;
    const inside = Math.hypot(fire.pos.x - 600, fire.pos.y - 430) <= fire.r + 9;
    r = applyOwCommand(s, { type: 'endTurn' }); // the thrall ends Cinder's turn where it stands
    if (!r.ok) throw new Error(r.error);
    // Whether it caught the thrall depends on where the fire landed.
    expect(!r.state.units[thrall.id]).toBe(inside);
  });

  it('Burn: fire hurts enemy ground units that end their turn inside, then dies out', () => {
    let s = blank();
    s.activePlayer = 'p2';
    const pyro = put(s, 'cin-pyromancer', 'p2', 400, 400);
    const spear = put(s, 'sky-spearman', 'p1', 600, 400);
    let r = applyOwCommand(s, { type: 'attack', unitId: pyro.id, targetId: spear.id });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const gryphon = put(s, 'sky-gryphon', 'p1', 610, 430); // flies in over the fire afterwards
    expect(s.burns).toHaveLength(1);
    const hp = s.units[spear.id]!.hp;
    r = applyOwCommand(s, { type: 'endTurn' }); // p2 → p1
    if (!r.ok) throw new Error(r.error);
    r = applyOwCommand(r.state, { type: 'endTurn' }); // p1 ends inside the fire
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[spear.id]!.hp).toBe(hp - 2);
    expect(r.state.units[gryphon.id]!.hp).toBe(gryphon.hp); // fliers are above it
    // Cinder's next two turn starts burn it down.
    expect(r.state.burns).toHaveLength(1);
    r = applyOwCommand(r.state, { type: 'endTurn' });
    r = r.ok ? applyOwCommand(r.state, { type: 'endTurn' }) : r;
    expect(r.ok && r.state.burns).toHaveLength(0);
  });

  /** A point at this distance from the water, walking east from the map's west edge at height y. */
  const fromWater = (s: OwState, want: (d: number) => boolean, y = 400) => {
    for (let x = 20; x < s.map.width; x += 1) {
      const p = { x, y };
      if (want(terrainDist(s.map, p, 'water'))) return p;
    }
    throw new Error('no such point');
  };

  it("Burn: fire doesn't take on water or beaches (a strike there still hurts)", () => {
    const s = blank();
    s.activePlayer = 'p1';
    const beach = fromWater(s, (d) => d > 3 && d < FIRE_SHORE - 4);
    const dry = { x: 200, y: 200 };
    expect(terrainDist(s.map, dry, 'water')).toBeGreaterThan(FIRE_SHORE + 60);
    const wet = fromWater(s, (d) => d < -20);
    s.burns = [beach, dry, wet].map((pos, i) => ({
      id: `f${i}`,
      owner: 'p2',
      pos,
      r: 45,
      damage: 2,
      turnsLeft: 2,
    }));
    expect(firesAt(s, beach, 10)).toEqual([]);
    expect(firesAt(s, wet, 10)).toEqual([]);
    expect(firesAt(s, dry, 10)).toHaveLength(1);
    const onBeach = put(s, 'sky-spearman', 'p1', beach.x, beach.y);
    const inField = put(s, 'sky-spearman', 'p1', dry.x, dry.y);
    const r = applyOwCommand(s, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[onBeach.id]!.hp).toBe(onBeach.hp);
    expect(r.state.units[inField.id]!.hp).toBe(inField.hp - 2);
  });

  it("Burn: fire doesn't take on a bridge: neither the bridge nor who stands on it burns", () => {
    const s = blank();
    s.activePlayer = 'p1';
    // Bridge the river at y = 400, from bank to bank.
    const west = fromWater(s, (d) => d < 0);
    let x = west.x;
    while (terrainDist(s.map, { x, y: 400 }, 'water') < 0) x++;
    const a = { x: west.x - 10, y: 400 };
    const b = { x: x + 10, y: 400 };
    const mid = { x: (a.x + b.x) / 2, y: 400 };
    s.map = { ...s.map, bridges: [{ id: 'br', a, b, halfWidth: BRIDGE_HALF_WIDTH }] };
    s.buildings.br = {
      id: 'br',
      owner: 'p1',
      defId: 'sky-bridge',
      pos: mid,
      hp: 2,
      remaining: 0,
      trainedThisTurn: false,
      span: { a, b },
    };
    s.burns = [{ id: 'f', owner: 'p2', pos: mid, r: 45, damage: 2, turnsLeft: 2 }];
    expect(firesAt(s, mid, 10)).toEqual([]);
    const spear = put(s, 'sky-spearman', 'p1', mid.x, mid.y);
    const r = applyOwCommand(s, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[spear.id]!.hp).toBe(spear.hp);
    expect(r.state.buildings.br!.hp).toBe(2);
  });

  it('Units walk right down the beach, overlapping the water a little (WADE), but no further', () => {
    const s = blank();
    s.activePlayer = 'p1';
    const r = UNIT_DEFS['sky-spearman']!.radius;
    // Its edge a little into the water: fine. Well into it: no.
    const wading = fromWater(s, (d) => d < r - WADE / 2);
    const swimming = fromWater(s, (d) => d < r - WADE * 2);
    const spear = put(s, 'sky-spearman', 'p1', wading.x - 80, wading.y);
    expect(terrainDist(s.map, spear.pos, 'water')).toBeGreaterThan(40);
    expect(planMove(s, spear, wading)).not.toBeNull();
    expect(planMove(s, spear, swimming)).toBeNull();
  });

  it('Burn: walking through fire burns too, but fire hurts a unit at most once a turn', () => {
    const s = blank();
    s.activePlayer = 'p1';
    const spear = put(s, 'sky-spearman', 'p1', 300, 400);
    const other = put(s, 'sky-spearman', 'p1', 300, 520);
    s.burns = [{ id: 'f', owner: 'p2', pos: { x: 400, y: 400 }, r: 40, damage: 2, turnsLeft: 2 }];
    const hp = spear.hp;
    spear.movesLeft = 400; // room to walk back in
    // Straight through the fire and out the far side.
    let r = applyOwCommand(s, { type: 'move', unitId: spear.id, to: { x: 480, y: 400 } });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[spear.id]!.hp).toBe(hp - 2);
    expect(r.events).toContainEqual(expect.objectContaining({ t: 'burned', unitId: spear.id, damage: 2 }));
    // Back into it to end the turn there: no second burn this turn.
    r = applyOwCommand(r.state, { type: 'move', unitId: spear.id, to: { x: 400, y: 400 } });
    if (!r.ok) throw new Error(r.error);
    r = applyOwCommand(r.state, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units[spear.id]!.hp).toBe(hp - 2);
    // A path that stays clear of the fire doesn't burn.
    expect(r.state.units[other.id]!.hp).toBe(other.hp);
  });
});

describe('siege power', () => {
  const hall = {
    id: 'h',
    owner: 'p2',
    pos: { x: 0, y: 0 },
    radius: 30,
    hp: 40,
    armor: 'structure' as const,
    fortified: false,
    building: true,
  };
  const unit = (defId: string) =>
    ({
      id: 'u',
      defId,
      owner: 'p1',
      pos: { x: 0, y: 0 },
      hp: 10,
      movesLeft: 0,
      hasAttacked: false,
      movedThisTurn: false,
    }) as unknown as OwUnit;
  it('Skyhold hits buildings harder, its Builders hardest; Pyromancers burn them double', () => {
    // Spearman: 5 melee × 0.6 vs structures × 1.5 = 4.5, rounds to 5 (was 3).
    expect(damage(unit('sky-spearman'), hall)).toBe(5);
    // Builder: 2 × 0.6 × 4 = 4.8, rounds to 5 (was 1).
    expect(damage(unit('sky-builder'), hall)).toBe(5);
    expect(damage(unit('cin-builder'), hall)).toBe(1);
    // Pyromancer: 5 magic × 1 × 2 = 10.
    expect(damage(unit('cin-pyromancer'), hall)).toBe(10);
    // Thornwild: no siege.
    expect(damage(unit('thorn-wolfkin'), hall)).toBe(
      UNIT_DEFS['thorn-wolfkin']!.attack * 0.6 >= 1
        ? Math.round(UNIT_DEFS['thorn-wolfkin']!.attack * 0.6)
        : 1,
    );
    // Not against units: a Spearman hits a Spearman as before.
    const spear = { ...hall, armor: 'heavy' as const, building: false };
    expect(damage(unit('sky-spearman'), spear)).toBe(4);
  });
});

describe('flak', () => {
  it('the Leviathan can hit fliers (siege alone could not), at 0.8', () => {
    const s = match().ow;
    s.units = {};
    s.buildings = {};
    s.activePlayer = 'p1';
    const lev = put(s, 'tide-leviathan', 'p1', 400, 400);
    const gryphon = put(s, 'sky-gryphon', 'p2', 600, 400);
    expect(attackableTargets(s, lev).map((t) => t.id)).toContain(gryphon.id);
    expect(damage(lev, targetOf(s, gryphon.id)!)).toBe(Math.round(UNIT_DEFS['tide-leviathan']!.attack * 0.8));
    // Other siege units still can't.
    expect(canHit({ ...UNIT_DEFS['tide-leviathan']!, vsAir: undefined }, 'air')).toBe(false);
  });
});

describe('renamed units', () => {
  it('an old id (from a save or replay) still finds its unit, but is never listed', async () => {
    const { RENAMED_UNITS, UNIT_DEFS, FACTIONS } = await import('../src/index.ts');
    for (const [old, id] of Object.entries(RENAMED_UNITS)) {
      expect(UNIT_DEFS[old]).toBe(UNIT_DEFS[id]);
      expect(Object.keys(UNIT_DEFS)).not.toContain(old);
      const f = FACTIONS[UNIT_DEFS[id]!.faction!]!;
      expect(f.units[old]).toBe(f.units[id]);
      expect(Object.keys(f.units)).not.toContain(old);
    }
  });
});

describe('even starts', () => {
  it('every faction starts a full game worth 36: its skirmish army, mana, Builder and Hall', async () => {
    const { FACTIONS, PLAYABLE_FACTIONS, HALL_REBUILD } = await import('../src/index.ts');
    for (const id of PLAYABLE_FACTIONS) {
      const f = FACTIONS[id]!;
      const cost = (u: string) => f.units[u]!.cost;
      const helpers = f.start.army.filter((a) => !f.units[a.defId]!.sovereign).map((a) => cost(a.defId));
      const worth =
        (f.start.battle ?? []).map(cost).reduce((t, c) => t + c, 0) +
        helpers.reduce((t, c) => t + c, 0) +
        // No buildings at all (Thornwild) is worth a Hall.
        (f.start.hall || Object.keys(f.buildings).length === 0 ? HALL_REBUILD.cost : 0) +
        f.start.mana;
      expect(worth, id).toBe(36);
    }
  });

  it('skirmish armies are 25 to 30 mana', async () => {
    const { FACTIONS, PLAYABLE_FACTIONS, battleArmy } = await import('../src/index.ts');
    for (const id of PLAYABLE_FACTIONS) {
      const cost = battleArmy(id).reduce((t, u) => t + FACTIONS[id]!.units[u]!.cost, 0);
      expect(cost).toBeGreaterThanOrEqual(25);
      expect(cost).toBeLessThanOrEqual(30);
    }
  });
});

describe('building prices', () => {
  it('every building costs less than a Hall (but the Rift Anchor, a second gate in Hell)', async () => {
    const { FACTIONS, PLAYABLE_FACTIONS, HALL_REBUILD } = await import('../src/index.ts');
    for (const f of PLAYABLE_FACTIONS)
      for (const b of Object.values(FACTIONS[f]!.buildings))
        if (b.role !== 'hall' && b.role !== 'riftAnchor')
          expect(b.cost, b.id).toBeLessThan(HALL_REBUILD.cost);
  });
});

describe('even prices', () => {
  it('every price you pay is a whole number: units (Thralls by the pair), buildings, the Hall and the Rite', async () => {
    const { FACTIONS, PLAYABLE_FACTIONS, HALL_REBUILD, RITE_COST, trainPrice } =
      await import('../src/index.ts');
    for (const f of PLAYABLE_FACTIONS) {
      for (const u of Object.keys(FACTIONS[f]!.units)) expect(trainPrice(u) % 1, u).toBe(0);
      for (const b of Object.values(FACTIONS[f]!.buildings)) expect(b.cost % 1, b.id).toBe(0);
      expect(FACTIONS[f]!.start.mana % 1, f).toBe(0);
    }
    expect(HALL_REBUILD.cost % 1).toBe(0);
    expect(RITE_COST % 1).toBe(0);
  });

  it('a Forge trains Thralls two at a time, for 1 mana', async () => {
    const { newMatch, applyMatchCommand, FACTIONS } = await import('../src/index.ts');
    const m = newMatch({ seed: 'thr', factions: { p1: 'cinder', p2: 'concord' } });
    m.ow.mana.p1 = 20;
    const forgeId = Object.values(FACTIONS.cinder!.buildings).find((b) => b.role === 'barracks')!.id;
    const hall = Object.values(m.ow.buildings).find((b) => b.owner === 'p1')!;
    const forge = { ...hall, id: 'forge-t', defId: forgeId, remaining: 0, trainedThisTurn: false };
    forge.pos = { x: hall.pos.x + 80, y: hall.pos.y };
    m.ow.buildings[forge.id] = forge;
    const before = Object.values(m.ow.units).filter((u) => u.defId === 'cin-thrall').length;
    const r = applyMatchCommand(m, {
      type: 'ow',
      cmd: { type: 'train', buildingId: forge.id, defId: 'cin-thrall' },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.values(r.state.ow.units).filter((u) => u.defId === 'cin-thrall').length).toBe(before + 2);
    expect(r.state.ow.mana.p1).toBe(19);
  });

  it('Thralls trained to a picked spot both stand there, not one by the Forge', async () => {
    const { newMatch, applyMatchCommand, FACTIONS, placeProblem, UNIT_DEFS } =
      await import('../src/index.ts');
    const m = newMatch({ seed: 'thr', factions: { p1: 'cinder', p2: 'concord' } });
    m.ow.mana.p1 = 20;
    const forgeDef = Object.values(FACTIONS.cinder!.buildings).find((b) => b.role === 'barracks')!;
    const hall = Object.values(m.ow.buildings).find((b) => b.owner === 'p1')!;
    const forge = { ...hall, id: 'forge-t', defId: forgeDef.id, remaining: 0, trainedThisTurn: false };
    forge.pos = { x: hall.pos.x + 80, y: hall.pos.y };
    m.ow.buildings[forge.id] = forge;
    const r0 = UNIT_DEFS['cin-thrall']!.radius;
    // The far end of the trainer's reach, on whichever side has room.
    const reach = forgeDef.radius + r0 + 80;
    const pos = Array.from({ length: 16 }, (_, i) => ({
      x: Math.round(forge.pos.x + reach * Math.cos((i * Math.PI) / 8)),
      y: Math.round(forge.pos.y + reach * Math.sin((i * Math.PI) / 8)),
    })).find((p) => !placeProblem(m.ow, forge.pos, forgeDef.radius, 'cin-thrall', p))!;
    expect(pos).toBeTruthy();
    const before = new Set(Object.keys(m.ow.units));
    const r = applyMatchCommand(m, {
      type: 'ow',
      cmd: { type: 'train', buildingId: forge.id, defId: 'cin-thrall', pos },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const fresh = Object.values(r.state.ow.units).filter((u) => !before.has(u.id));
    expect(fresh).toHaveLength(2);
    for (const u of fresh) expect(Math.hypot(u.pos.x - pos.x, u.pos.y - pos.y)).toBeLessThan(r0 * 2 + 20);
  });
});
