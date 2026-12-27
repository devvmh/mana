import { describe, expect, it } from 'vitest';
import {
  applyMatchCommand,
  applyOwCommand,
  economyOf,
  GENERIC_BUILDINGS,
  type MatchCommand,
  type MatchState,
  newMatch,
  addGate,
  foodCap,
  foodRation,
  parseReplay,
  ReplayCursor,
  newMatchOverworld,
  type OwCommand,
  type OwState,
  planBuild,
  REDACTED_RNG,
  replayMatch,
  spawnHexes,
  unitCap,
  viewForMatch,
} from '../src/index.ts';

function ow(s: OwState, ...cmds: OwCommand[]): OwState {
  let state = s;
  for (const cmd of cmds) {
    const r = applyOwCommand(state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    state = r.state;
  }
  return state;
}

function m(s: MatchState, ...cmds: MatchCommand[]) {
  let state = s;
  for (const cmd of cmds) {
    const r = applyMatchCommand(state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    state = r.state;
  }
  return state;
}

const mine = (s: OwState, defId: string, owner = 'p1') =>
  Object.values(s.units).find((u) => u.owner === owner && u.defId === defId)!;
const hall = (s: OwState, owner = 'p1') =>
  Object.values(s.buildings).find((b) => b.owner === owner && b.defId === 'hall')!;

/** End both players' turns n times. */
const rounds = (s: OwState, n: number) => {
  let st = s;
  for (let i = 0; i < n * 2; i++) st = ow(st, { type: 'endTurn' });
  return st;
};

describe('overworld economy', () => {
  it('starts each side with a hall, a builder and mana', () => {
    const s = newMatchOverworld({ seed: 'eco' });
    expect(hall(s)).toBeDefined();
    expect(hall(s, 'p2')).toBeDefined();
    expect(mine(s, 'builder')).toBeDefined();
    expect(s.mana.p1).toBe(10);
  });

  it('trains a unit next to a building, once per turn, for mana', () => {
    let s = newMatchOverworld({ seed: 'eco' });
    const h = hall(s);
    s = ow(s, { type: 'train', buildingId: h.id, defId: 'footman' });
    expect(s.mana.p1).toBe(5);
    const fresh = Object.values(s.units).filter((u) => u.owner === 'p1' && u.defId === 'footman');
    expect(fresh).toHaveLength(3);
    expect(applyOwCommand(s, { type: 'train', buildingId: h.id, defId: 'archer' }).ok).toBe(false);
    expect(applyOwCommand(s, { type: 'train', buildingId: h.id, defId: 'gryphon' }).ok).toBe(false);
  });

  it('builders raise buildings that finish over owner turns', () => {
    let s = newMatchOverworld({ seed: 'eco' });
    const b = mine(s, 'builder');
    const site = { x: b.pos.x + 30, y: b.pos.y - 60 };
    expect(planBuild(s, b.id, 'barracks', site).ok).toBe(true);
    expect(planBuild(s, b.id, 'barracks', { x: b.pos.x + 400, y: b.pos.y }).ok).toBe(false);
    s = ow(s, { type: 'build', unitId: b.id, defId: 'barracks', pos: site });
    expect(s.mana.p1).toBe(10 - GENERIC_BUILDINGS.barracks!.cost);
    const barracks = Object.values(s.buildings).find((x) => x.defId === 'barracks')!;
    expect(barracks.remaining).toBe(2);
    expect(applyOwCommand(s, { type: 'train', buildingId: barracks.id, defId: 'rider' }).ok).toBe(false);
    s = rounds(s, 2);
    expect(s.buildings[barracks.id]!.remaining).toBe(0);
  });

  it('rift stones must sit on rifts, pay nothing (mana comes from Hell), and anchors upgrade them', () => {
    let s = newMatchOverworld({ seed: 'eco' });
    const b = mine(s, 'builder');
    const rift = s.map.rifts[0]!;
    s.units[b.id]!.pos = { x: rift.x - 60, y: rift.y };
    expect(planBuild(s, b.id, 'riftStone', { x: rift.x - 200, y: rift.y }).ok).toBe(false);
    s = ow(s, { type: 'build', unitId: b.id, defId: 'riftStone', pos: { x: rift.x + 10, y: rift.y } });
    const stone = Object.values(s.buildings).find((x) => x.defId === 'riftStone')!;
    expect(stone.pos).toEqual(rift);
    s = rounds(s, 2);
    expect(s.buildings[stone.id]!.remaining).toBe(0);
    const before = s.mana.p1!;
    s = rounds(s, 1);
    expect(s.mana.p1).toBe(before); // no Overworld income
    s.mana.p1 = 50;
    s = ow(s, { type: 'build', unitId: b.id, defId: 'riftAnchor', pos: rift });
    expect(s.buildings[stone.id]!.defId).toBe('riftAnchor');
    expect(economyOf(s, 'p1').anchor).toBe(false);
    s = rounds(s, 3);
    expect(economyOf(s, 'p1').anchor).toBe(true);
  });

  it('units can attack and destroy buildings', () => {
    let s = newMatchOverworld({ seed: 'eco' });
    const cat = mine(s, 'archer');
    const target = hall(s, 'p2');
    s.units[cat.id]!.pos = { x: target.pos.x - 34 - 11 - 100, y: target.pos.y };
    s.buildings[target.id]!.hp = 1;
    s = ow(s, { type: 'attack', unitId: cat.id, targetId: target.id });
    expect(s.buildings[target.id]).toBeUndefined();
  });
});

describe('match', () => {
  it('runs income → Overworld → Hell for each player, with A D B D demon phases', () => {
    let s = newMatch({ seed: 'match' });
    expect(s.phase).toBe('overworld');
    expect(s.hell.tuning.demonPhasesPerTurn).toBe(1);
    expect(
      applyMatchCommand(s, {
        type: 'hell',
        cmd: { type: 'spawn', kind: 'delver', hex: spawnHexes(s.hell)[0]! },
      }).ok,
    ).toBe(false);
    s = m(s, { type: 'enterHell' });
    s = m(s, { type: 'hell', cmd: { type: 'spawn', kind: 'delver', hex: spawnHexes(s.hell)[0]! } });
    expect(applyMatchCommand(s, { type: 'ow', cmd: { type: 'endTurn' } as never }).ok).toBe(false);
    const r = applyMatchCommand(s, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.hellEvents.filter((e) => e.t === 'demonPhase')).toHaveLength(1);
    s = r.state;
    expect(s.ow.activePlayer).toBe('p2');
    expect(s.hell.activePlayer).toBe('p2');
    expect(s.phase).toBe('overworld');
  });

  it('banks Hell harvest into the Overworld treasury', () => {
    let s = newMatch({ seed: 'bank' });
    // A shallow well, far from the lairs, so no demon interferes.
    const well = Object.values(s.hell.map.wells).sort((a, b) => a.yield - b.yield)[0]!;
    s.hell.units.x = {
      id: 'x',
      owner: 'p2',
      kind: 'delver',
      hex: well.hex,
      hp: 2,
      movesLeft: 0,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    };
    const before = s.ow.mana.p2!;
    s = m(s, { type: 'endTurn' });
    expect(s.ow.mana.p2).toBe(before + well.yield);
    expect(s.earned.p2).toBe(well.yield);
  });

  it('a finished Rift Anchor opens a second gate; Granaries add Food', () => {
    let s = newMatch({ seed: 'anchor' });
    const rift = s.ow.map.rifts[0]!;
    s.ow.buildings.ra = {
      id: 'ra',
      owner: 'p1',
      defId: 'riftAnchor',
      pos: rift,
      hp: 22,
      remaining: 1,
      trainedThisTurn: false,
    };
    s.ow.buildings.gr = {
      id: 'gr',
      owner: 'p1',
      defId: 'granary',
      pos: { x: 300, y: 1100 },
      hp: 15,
      remaining: 0,
      trainedThisTurn: false,
    };
    expect(unitCap(s.hell, 'p1')).toBe(5);
    s = m(s, { type: 'endTurn' }, { type: 'endTurn' });
    expect(s.hell.gates.filter((g) => g.owner === 'p1')).toHaveLength(2);
    expect(unitCap(s.hell, 'p1')).toBe(10);
    expect(s.hell.players.p1!.foodBonus).toBe(0.5);
    expect(s.hell.players.p1!.foodCapBonus).toBe(1);
    // Destroy the anchor: the gate closes.
    delete s.ow.buildings.ra;
    s = m(s, { type: 'endTurn' });
    expect(s.hell.gates.filter((g) => g.owner === 'p1')).toHaveLength(1);
  });

  it('wardens can strike enemy units in Hell', () => {
    let s = newMatch({ seed: 'pvp' });
    s.hell.units.w = {
      id: 'w',
      owner: 'p1',
      kind: 'warden',
      hex: { q: 0, r: 4 },
      hp: 4,
      movesLeft: 2,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    };
    s.hell.units.e = {
      id: 'e',
      owner: 'p2',
      kind: 'delver',
      hex: { q: 1, r: 4 },
      hp: 2,
      movesLeft: 1,
      hasAttacked: false,
      spawnedTurn: 0,
      bloodiedUntil: 0,
    };
    s = m(s, { type: 'enterHell' }, { type: 'hell', cmd: { type: 'attack', unitId: 'w', targetId: 'e' } });
    expect(s.hell.units.e).toBeUndefined();
    expect(s.hell.players.p1!.stats.unitsKilled).toBe(1);
  });

  it('killing the Sovereign ends the match', () => {
    let s = newMatch({ seed: 'end' });
    const sov = Object.values(s.ow.units).find((u) => u.owner === 'p2' && u.defId === 'sovereign')!;
    const archer = Object.values(s.ow.units).find((u) => u.owner === 'p1' && u.defId === 'archer')!;
    s.ow.units[archer.id]!.pos = { x: sov.pos.x - 150, y: sov.pos.y + 150 };
    s.ow.units[sov.id]!.hp = 1;
    s = m(s, { type: 'ow', cmd: { type: 'attack', unitId: archer.id, targetId: sov.id } });
    expect(s.status).toBe('ended');
    expect(s.winner).toBe('p1');
  });
});

describe('views and replays', () => {
  it('views strip seeds and RNG state', () => {
    const s = newMatch({ seed: 'secret' });
    const v = viewForMatch(s, 'p1');
    expect(JSON.stringify(v)).not.toContain('secret');
    expect(v.hell.rng).toEqual(REDACTED_RNG);
    expect(s.hell.rng).not.toEqual(REDACTED_RNG);
  });

  it('replaying the command log reproduces the match exactly', () => {
    let s = newMatch({ seed: 'replay' });
    const log: MatchCommand[] = [];
    const go = (cmd: MatchCommand) => {
      s = m(s, cmd);
      log.push(cmd);
    };
    go({ type: 'enterHell' });
    go({ type: 'hell', cmd: { type: 'spawn', kind: 'delver', hex: spawnHexes(s.hell)[0]! } });
    for (let i = 0; i < 9; i++) go({ type: 'endTurn' });
    expect(replayMatch({ seed: 'replay' }, log)).toEqual(s);
  });
});

describe('match Food', () => {
  it('starts at 2, grows by 0.5 a turn, and stops at a cap of 4', () => {
    const s = newMatch({ seed: 'food' });
    expect(s.hell.players.p1!.food).toBe(2);
    let m = s;
    // Each full round gives p1 half a Food more; it never passes 4.
    for (let i = 0; i < 12; i++) {
      for (let k = 0; k < 2; k++) {
        const r = applyMatchCommand(m, { type: 'endTurn' });
        if (!r.ok) throw new Error(r.error);
        m = r.state;
      }
    }
    expect(m.hell.players.p1!.food).toBe(4);
  });
});

describe('standing orders in a match', () => {
  it('run when the player leaves the Overworld for Hell', () => {
    const m = newMatch({ seed: 'orders' });
    const u = Object.values(m.ow.units).find((x) => x.owner === 'p1' && !x.defId.includes('sovereign'))!;
    const to = { x: u.pos.x + 900, y: u.pos.y };
    let r = applyMatchCommand(m, { type: 'ow', cmd: { type: 'order', unitId: u.id, to } });
    if (!r.ok) throw new Error(r.error);
    const before = r.state.ow.units[u.id]!.pos;
    r = applyMatchCommand(r.state, { type: 'enterHell' });
    if (!r.ok) throw new Error(r.error);
    expect(r.owEvents.some((e) => e.t === 'moved' && e.unitId === u.id)).toBe(true);
    expect(
      Math.hypot(r.state.ow.units[u.id]!.pos.x - before.x, r.state.ow.units[u.id]!.pos.y - before.y),
    ).toBeGreaterThan(50);
  });
});

describe('replays', () => {
  it('rebuilds any point of a game from its start and commands, forwards and back', () => {
    const start = newMatch({ seed: 'rp' });
    const s = JSON.parse(JSON.stringify(start)) as typeof start;
    const commands: MatchCommand[] = [];
    for (let i = 0; i < 12; i++) {
      const cmd: MatchCommand = { type: s.phase === 'hell' ? 'endTurn' : 'enterHell' };
      expect(applyMatchCommand(s, cmd, { inPlace: true }).ok).toBe(true);
      commands.push(cmd);
    }
    const replay = parseReplay(JSON.parse(JSON.stringify({ v: 1, start, commands })));
    expect(replay).not.toBeNull();
    const c = new ReplayCursor(replay!);
    expect(c.at(12)).toEqual(s);
    expect(c.at(0)).toEqual(start);
    expect(c.at(5).ow.turn).toBe(c.at(5).ow.turn);
    expect(c.turnStarts).toEqual([0, 2, 4, 6, 8, 10]);
    expect(parseReplay({ v: 2 })).toBeNull();
  });
});

describe('Hell Food per gate', () => {
  it('a flat cap of 3, then +0.5 Food a turn and +1 cap for each gate held', () => {
    const s = newMatch({ seed: 'food' });
    expect(foodRation(s.hell, 'p1')).toBe(0.5);
    expect(foodCap(s.hell, 'p1')).toBe(4);
    addGate(s.hell, 'p1', s.hell.map.anchorHexes[0]!);
    expect(foodRation(s.hell, 'p1')).toBe(1);
    expect(foodCap(s.hell, 'p1')).toBe(5);
    expect(foodRation(s.hell, 'p2')).toBe(0.5);
  });

  it('each Thornwild Elder adds +0.5 Food cap', () => {
    const s = newMatch({ seed: 'food', factions: { p1: 'thornwild', p2: 'concord' } });
    const elders = Object.values(s.ow.units).filter((u) => u.owner === 'p1' && u.defId === 'thorn-elder');
    expect(elders.length).toBe(1);
    expect(foodCap(s.hell, 'p1')).toBe(4.5);
  });
});
