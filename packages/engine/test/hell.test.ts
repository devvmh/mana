import { describe, expect, it } from 'vitest';
import {
  applyHellCommand,
  type HellCommand,
  type HellEvent,
  type HellState,
  type Demon,
  type HellUnit,
  hex,
  hexDistance,
  hexAttraction,
  homeWeighted,
  hexKey,
  legalCommands,
  newHellGame,
  nextInt,
  planDemon,
  reflect,
  planAllDemons,
  runDemonPhase,
  noticeRange,
  explainDemon,
  hexNeighbors,
  seedRng,
  unitAttraction,
  unitDanger,
} from '../src/index.ts';

/** A game with no demons, no wells and no wanderers: a blank board for hand-built scenarios. */
function blank(seed = 'test'): HellState {
  const s = newHellGame({ seed, tuning: { wanderer: { baseOdds: 0, oddsStep: 0 } } });
  s.demons = [];
  s.map.wells = {};
  return s;
}

function addUnit(
  s: HellState,
  kind: 'delver' | 'warden',
  at: { q: number; r: number },
  extra: Partial<HellUnit> = {},
) {
  const id = `u${s.nextId++}`;
  const stats = s.tuning.units[kind];
  s.units[id] = {
    id,
    owner: 'p1',
    kind,
    hex: hex(at.q, at.r),
    hp: stats.hp,
    movesLeft: stats.move,
    hasAttacked: false,
    spawnedTurn: 0,
    bloodiedUntil: 0,
    // Test units have just moved, so demons can smell them (still units go unnoticed).
    stirred: true,
    ...extra,
  };
  return s.units[id]!;
}

function addDemon(s: HellState, at: { q: number; r: number }, lair = hex(at.q, at.r)) {
  const id = `d${s.nextId++}`;
  s.demons.push({ id, kind: 'resident', hex: hex(at.q, at.r), lair, exit: null });
  return id;
}

function run(s: HellState, ...cmds: HellCommand[]) {
  let state = s;
  const events = [];
  for (const cmd of cmds) {
    const r = applyHellCommand(state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

describe('map generation', () => {
  it('is deterministic per seed and point-symmetric', () => {
    const a = newHellGame({ seed: 'map' });
    const b = newHellGame({ seed: 'map' });
    expect(a.map).toEqual(b.map);
    for (const w of Object.values(a.map.wells)) {
      expect(a.map.wells[hexKey(reflect(w.hex))]?.yield).toBe(w.yield);
    }
  });

  it('places deep wells by the lairs and shallow wells by the gate', () => {
    const s = newHellGame({ seed: 'wells' });
    const wells = Object.values(s.map.wells);
    expect(wells.filter((w) => w.yield === 4).length).toBe(4);
    const gate = s.gates[0]!.hex;
    expect(wells.some((w) => w.yield === 1 && hexDistance(w.hex, gate) <= 2)).toBe(true);
    for (const w of wells)
      for (const o of wells) if (w !== o) expect(hexDistance(w.hex, o.hex)).toBeGreaterThan(1);
  });
});

describe('spawning and moving', () => {
  it('spends food, respects the cap and stops new units acting', () => {
    const s = blank();
    const gate = s.gates[0]!.hex;
    s.players.p1!.food = 4;
    const { state } = run(s, { type: 'spawn', kind: 'delver', hex: gate });
    expect(state.players.p1!.food).toBe(2);
    const id = Object.keys(state.units)[0]!;
    const r = applyHellCommand(state, { type: 'move', unitId: id, to: reflect(gate) });
    expect(r.ok).toBe(false);
    expect(applyHellCommand(state, { type: 'spawn', kind: 'warden', hex: gate }).ok).toBe(false);
  });

  it('solo Food is lean: 8 to start, no ration, and 8 more on turn 10', () => {
    let s = blank();
    expect(s.players.p1!.food).toBe(8);
    for (let t = 1; t < 9; t++) s = run(s, { type: 'endTurn' }).state;
    expect(s.turn).toBe(9);
    expect(s.players.p1!.food).toBe(8);
    const r = run(s, { type: 'endTurn' });
    expect(r.state.turn).toBe(10);
    expect(r.state.players.p1!.food).toBe(16);
    expect(r.events).toContainEqual({ t: 'resupplied', player: 'p1', amount: 8 });
  });

  it('only moves to reachable hexes, spending moves', () => {
    const s = blank();
    const u = addUnit(s, 'warden', { q: 0, r: 4 });
    expect(applyHellCommand(s, { type: 'move', unitId: u.id, to: hex(0, 7) }).ok).toBe(false);
    const { state } = run(s, { type: 'move', unitId: u.id, to: hex(1, 5) });
    expect(state.units[u.id]!.hex).toEqual(hex(1, 5));
    expect(state.units[u.id]!.movesLeft).toBe(0);
  });

  it('never mutates the input state', () => {
    const s = blank();
    const before = JSON.stringify(s);
    run(s, { type: 'spawn', kind: 'delver', hex: s.gates[0]!.hex }, { type: 'endTurn' });
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('income, food and sin', () => {
  it('pays delvers on wells at the start of the next turn and refills food', () => {
    const s = blank();
    s.map.wells[hexKey(hex(0, 4))] = { hex: hex(0, 4), yield: 2 };
    addUnit(s, 'delver', { q: 0, r: 4 });
    const { state, events } = run(s, { type: 'endTurn' });
    expect(state.players.p1!.mana).toBe(2);
    expect(state.players.p1!.food).toBe(8);
    expect(state.sin[hexKey(hex(0, 4))]).toBe(2);
    expect(events.some((e) => e.t === 'harvested')).toBe(true);
  });

  it('hatches a larva when sin is full', () => {
    const s = blank();
    s.map.wells[hexKey(hex(0, 4))] = { hex: hex(0, 4), yield: 4 };
    s.sin[hexKey(hex(0, 4))] = 10;
    addUnit(s, 'delver', { q: 0, r: 4 });
    const { state, events } = run(s, { type: 'endTurn' });
    expect(Object.keys(state.larvae)).toHaveLength(1);
    expect(state.sin[hexKey(hex(0, 4))]).toBeUndefined();
    expect(events.some((e) => e.t === 'larvaHatched')).toBe(true);
  });
});

describe('demons', () => {
  it('target the most attractive hex in sense and step toward it', () => {
    const s = blank();
    const d = addDemon(s, { q: 0, r: 0 });
    addUnit(s, 'delver', { q: 3, r: 0 });
    addUnit(s, 'delver', { q: -3, r: 0 }, { bloodiedUntil: 5 });
    const intent = planDemon(
      s,
      s.demons.find((x) => x.id === d)!,
    );
    expect(intent.target).toEqual(hex(-3, 0));
    expect(intent.path).toHaveLength(1);
    expect(intent.tie).toBe(false);
  });

  it('flag ties in the preview and resolve them with the rng', () => {
    const s = blank();
    addDemon(s, { q: 0, r: 0 });
    addUnit(s, 'delver', { q: 3, r: 0 });
    addUnit(s, 'delver', { q: -3, r: 0 });
    expect(planDemon(s, s.demons[0]!).tie).toBe(true);
    expect(planDemon(s, s.demons[0]!, seedRng('x')).target).not.toBeNull();
  });

  it('corrupt a caught unit on a well into a husk, and devour one off a well', () => {
    const s = blank();
    s.map.wells[hexKey(hex(1, 0))] = { hex: hex(1, 0), yield: 2 };
    addDemon(s, { q: 0, r: 0 });
    const onWell = addUnit(s, 'delver', { q: 1, r: 0 }, { bloodiedUntil: 9 });
    const offWell = addUnit(s, 'delver', { q: -1, r: 0 });
    s.tuning.demonPhasesPerTurn = 1;
    let { state, events } = run(s, { type: 'endTurn' });
    expect(state.units[onWell.id]).toBeUndefined();
    expect(Object.values(state.husks)).toHaveLength(1);
    expect(events.find((e) => e.t === 'corrupted')).toBeTruthy();
    expect(state.units[offWell.id]).toBeDefined();
    state.units[offWell.id]!.stirred = true; // it moves again (a still unit goes unnoticed)
    ({ state, events } = run(state, { type: 'endTurn' }));
    expect(state.units[offWell.id]).toBeUndefined();
    expect(events.find((e) => e.t === 'devoured')).toBeTruthy();
  });

  it('batter gates and pay an overrun burst at zero seal', () => {
    const s = blank();
    const g = s.gates[0]!;
    g.seal = 1;
    const next = g.hex.q < 0 ? hex(g.hex.q + 1, g.hex.r) : hex(g.hex.q - 1, g.hex.r);
    addDemon(s, next);
    // Battering is a strike: a demon beside the gate, drawn there by a unit on it, stays and hits.
    addUnit(s, 'warden', g.hex);
    const { state, events } = run(s, { type: 'endTurn' });
    expect(events.some((e) => e.t === 'gateOverrun')).toBe(true);
    expect(state.players.p1!.mana).toBe(25);
    expect(state.gates[0]!.reopenTurn).not.toBeNull();
  });

  it('are drawn by heat left from combat', () => {
    const s = blank();
    addDemon(s, { q: 0, r: 0 });
    s.heat[hexKey(hex(0, 3))] = 4;
    expect(planDemon(s, s.demons[0]!).target).toEqual(hex(0, 3));
  });
});

describe('combat and danger', () => {
  it('wardens kill husks, leaving heat and bloodying themselves', () => {
    const s = blank();
    s.husks.h1 = { id: 'h1', hex: hex(1, 0), hp: 2 };
    const w = addUnit(s, 'warden', { q: 0, r: 0 });
    const { state } = run(s, { type: 'attack', unitId: w.id, targetId: 'h1' });
    expect(state.husks.h1).toBeUndefined();
    expect(state.heat[hexKey(hex(1, 0))]).toBe(4);
    expect(state.units[w.id]!.bloodiedUntil).toBeGreaterThanOrEqual(state.turn);
  });

  it('badges the unit a demon will catch as red, and one it walks up to as orange', () => {
    const s = blank();
    addDemon(s, { q: 0, r: 0 });
    const beside = addUnit(s, 'delver', { q: 1, r: 0 });
    expect(unitDanger(s, beside.id)).toBe('red');
    const t = blank();
    addDemon(t, { q: 0, r: 0 });
    const near = addUnit(t, 'delver', { q: 2, r: 0 });
    const far = addUnit(t, 'delver', { q: 0, r: 6 });
    expect(unitDanger(t, near.id)).toBe('orange');
    expect(unitDanger(t, far.id)).toBe('safe');
  });
});

describe('determinism', () => {
  it('replays a random game identically from its seed and command log', () => {
    const play = () => {
      let s = newHellGame({ seed: 'replay', maxTurns: 12 });
      const pick = seedRng('bot');
      const log: HellCommand[] = [];
      for (let i = 0; i < 400 && s.status === 'playing'; i++) {
        const cmds = legalCommands(s);
        const cmd = cmds[nextInt(pick, cmds.length)]!;
        const r = applyHellCommand(s, cmd);
        if (!r.ok) throw new Error(r.error);
        s = r.state;
        log.push(cmd);
      }
      return { s, log };
    };
    const a = play();
    const b = play();
    expect(b.s).toEqual(a.s);
    let replay = newHellGame({ seed: 'replay', maxTurns: 12 });
    for (const cmd of a.log) {
      const r = applyHellCommand(replay, cmd, { inPlace: true });
      if (!r.ok) throw new Error(r.error);
      replay = r.state;
    }
    expect(replay).toEqual(a.s);
  });

  it('ends after maxTurns', () => {
    let s = newHellGame({ seed: 'end', maxTurns: 3 });
    for (let i = 0; i < 3; i++) s = run(s, { type: 'endTurn' }).state;
    expect(s.status).toBe('ended');
    expect(applyHellCommand(s, { type: 'endTurn' }).ok).toBe(false);
  });
});

describe('Hellsworn (Cinder)', () => {
  const cinder = (s: HellState) => {
    s.players.p1!.traits = { delverMove: null, hellsworn: true, offering: true };
  };

  it('half attraction while unhurt, double once Bloodied', () => {
    const s = blank();
    const plain = addUnit(s, 'warden', { q: 0, r: 0 });
    expect(unitAttraction(s, plain)).toBe(1);
    plain.bloodiedUntil = s.turn;
    expect(unitAttraction(s, plain)).toBe(3); // 1 + 2 Bloodied
    cinder(s);
    expect(unitAttraction(s, plain)).toBe(6); // twice anyone else's
    plain.bloodiedUntil = 0;
    s.heat[hexKey(plain.hex)] = 3;
    expect(unitAttraction(s, plain)).toBe(2); // floor((1 + 3) / 2)
  });

  it('a demon picks a Bloodied Cinder unit over a Bloodied unit of another faction', () => {
    const s = blank();
    s.players.p2 = {
      ...structuredCloneish(s.players.p1!),
      traits: { delverMove: null, hellsworn: false, offering: false },
    };
    cinder(s);
    const mine = addUnit(s, 'warden', { q: 2, r: 0 }, { bloodiedUntil: 99 });
    const theirs = addUnit(s, 'warden', { q: -2, r: 0 }, { bloodiedUntil: 99, owner: 'p2' });
    addDemon(s, { q: 0, r: 0 });
    expect(unitAttraction(s, mine)).toBeGreaterThan(unitAttraction(s, theirs));
    const plan = planDemon(s, s.demons[0]!);
    expect(plan.target).toEqual(mine.hex);
    expect(hexDistance(plan.end, mine.hex)).toBeLessThan(hexDistance(plan.end, theirs.hex));
  });
});

describe('demon rules (move or strike, stillness, Sin and Larvae)', () => {
  it('a demon that walks up to a unit does not catch it in the same phase', () => {
    const s = blank();
    s.tuning.demonPhasesPerTurn = 1;
    addDemon(s, { q: 0, r: 0 });
    const u = addUnit(s, 'warden', { q: 2, r: 0 });
    const { state, events } = run(s, { type: 'endTurn' });
    expect(events.some((e) => e.t === 'demonMoved')).toBe(true);
    expect(state.units[u.id]).toBeDefined();
    expect(hexDistance(state.demons[0]!.hex, u.hex)).toBe(1);
    // Within the turn it walked up, it can't strike yet: the unit gets a turn to react.
    expect(planDemon(state, state.demons[0]!).strike).toBe(false);
    // If the unit stays put and keeps giving itself away, the next turn's phase is a strike.
    state.units[u.id]!.stirred = true;
    const next = run(state, { type: 'endTurn' });
    expect(next.state.units[u.id]).toBeUndefined();
    expect(next.events.some((e) => e.t === 'demonMoved')).toBe(false);
  });

  it('a unit that stays still and is not harvesting has no scent', () => {
    const s = blank();
    addDemon(s, { q: 0, r: 0 });
    const still = addUnit(s, 'warden', { q: 1, r: 0 }, { stirred: false });
    expect(unitAttraction(s, still)).toBe(0);
    expect(unitDanger(s, still.id)).toBe('orange');
    expect(planDemon(s, s.demons[0]!).strike).toBe(false);
    // A harvesting Delver is never still: the well gives it away.
    s.map.wells[hexKey(hex(3, 0))] = { hex: hex(3, 0), yield: 2 };
    const harvester = addUnit(s, 'delver', { q: 3, r: 0 }, { stirred: false });
    expect(unitAttraction(s, harvester)).toBe(2);
  });

  it("moving, spawning and fighting stir a unit; its owner's next turn quiets it", () => {
    const s = blank();
    const u = addUnit(s, 'warden', { q: 0, r: 3 }, { stirred: false });
    const { state } = run(s, { type: 'move', unitId: u.id, to: hex(0, 2) });
    expect(state.units[u.id]!.stirred).toBe(true);
    const after = run(state, { type: 'endTurn' }, { type: 'endTurn' }).state;
    expect(after.units[u.id]!.stirred).toBe(false);
  });

  it('Sin and Larvae draw demons a little', () => {
    const s = blank();
    s.map.wells[hexKey(hex(3, 0))] = { hex: hex(3, 0), yield: 2 };
    s.sin[hexKey(hex(3, 0))] = 8;
    expect(hexAttraction(s, hex(3, 0))).toBe(2);
    s.larvae.l1 = { id: 'l1', hex: hex(-3, 0), hp: 3 };
    expect(hexAttraction(s, hex(-3, 0))).toBe(s.tuning.scent.larva);
  });

  it('a demon eats a Larva beside it', () => {
    const s = blank();
    s.tuning.demonPhasesPerTurn = 1;
    addDemon(s, { q: 0, r: 0 });
    s.larvae.l1 = { id: 'l1', hex: hex(1, 0), hp: 3 };
    const { state, events } = run(s, { type: 'endTurn' });
    expect(state.larvae.l1).toBeUndefined();
    expect(events.some((e) => e.t === 'larvaDevoured')).toBe(true);
  });

  it('demons roam with no lair to return to', () => {
    const s = blank();
    addDemon(s, { q: 0, r: 0 }, hex(-5, 0));
    const plan = planDemon(s, s.demons[0]!);
    expect(plan.drifting).toBe(true);
  });
});

describe('the gentle pull home', () => {
  it('prey far from where a demon started pulls it more weakly', () => {
    const s = blank();
    const u = addUnit(s, 'warden', { q: 0, r: 0 });
    addDemon(s, { q: 3, r: 0 }, hex(1, 0));
    addDemon(s, { q: -3, r: 0 }, hex(-6, 0));
    const [near, far] = s.demons as [Demon, Demon];
    expect(homeWeighted(s, near, u.hex, 1)).toBe(1);
    expect(homeWeighted(s, far, u.hex, 1)).toBeLessThan(1);
    const why = explainDemon(s, far);
    if (why.kind === 'hunt') expect(why.homeFade).toBeGreaterThan(0);
  });
});

const structuredCloneish = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe('wanderers', () => {
  const wanderer = (s: HellState, at: { q: number; r: number }) => {
    s.demons.push({
      id: 'w1',
      kind: 'wanderer',
      hex: hex(at.q, at.r),
      lair: null,
      exit: reflect(hex(at.q, at.r)),
    });
  };

  it('only one at a time: no rift cracks while a wanderer is crossing', () => {
    const s = blank();
    wanderer(s, { q: 2, r: 0 });
    s.wanderer.odds = 1; // would certainly crack, if allowed
    const events: HellEvent[] = [];
    runDemonPhase(s, 0, events);
    expect(events.some((e) => e.t === 'riftCrack')).toBe(false);
    expect(s.wanderer.crack).toBeNull();
  });

  it('a boxed-in wanderer fades back out after 2 phases instead of staying forever (regression)', () => {
    const s = blank();
    wanderer(s, { q: 2, r: 0 });
    for (const [i, n] of hexNeighbors(hex(2, 0)).entries()) s.husks[`h${i}`] = { id: `h${i}`, hex: n, hp: 3 };
    const events: HellEvent[] = [];
    runDemonPhase(s, 0, events);
    expect(s.demons.map((d) => d.id)).toEqual(['w1']);
    runDemonPhase(s, 1, events);
    expect(s.demons).toHaveLength(0);
    expect(events).toContainEqual({ t: 'wandererLeft', demonId: 'w1' });
  });
});

describe('scent: rich harvests carry far', () => {
  const well = (s: HellState, q: number, r: number, y: number) =>
    (s.map.wells[`${q},${r}`] = { hex: hex(q, r), yield: y });
  const planOf = (s: HellState, id: string) => planAllDemons(s).find((p) => p.demonId === id)!;

  it('a Delver on a deep well is noticed from 7 hexes away and gets eaten', () => {
    const s = blank();
    well(s, 0, 0, 4);
    const u = addUnit(s, 'delver', { q: 0, r: 0 });
    expect(unitAttraction(s, u)).toBe(4);
    // Deep wells lie by the demons' starts, so the pull home doesn't fade this one.
    const d = addDemon(s, { q: 7, r: 0 }, hex(1, 0));
    expect(planOf(s, d).target).toEqual(hex(0, 0));
    let caught = false;
    for (let i = 0; i < 10 && !caught; i++) {
      const events: HellEvent[] = [];
      for (const x of s.demons) delete x.movedThisTurn; // a new turn each phase
      runDemonPhase(s, 1, events);
      caught = events.some((e) => e.t === 'corrupted');
    }
    expect(caught).toBe(true);
  });

  it('a shallow or middling well is only noticed close up', () => {
    const s = blank();
    well(s, 0, 0, 2);
    addUnit(s, 'delver', { q: 0, r: 0 });
    const d = addDemon(s, { q: 7, r: 0 });
    expect(planOf(s, d).target).not.toEqual(hex(0, 0));
  });

  it('fresh Heat closer to the demon wins over a far deep harvest', () => {
    const s = blank();
    well(s, 0, 0, 4);
    addUnit(s, 'delver', { q: 0, r: 0 });
    const d = addDemon(s, { q: 7, r: 0 });
    s.heat['5,0'] = 4;
    expect(planOf(s, d).target).toEqual(hex(5, 0));
  });
});

describe('the demon tutor', () => {
  it('explains a hunt piece by piece, and a demon with nothing to chase', () => {
    const s = blank();
    s.map.wells['0,0'] = { hex: hex(0, 0), yield: 4 };
    addUnit(s, 'delver', { q: 0, r: 0 });
    const id = addDemon(s, { q: 5, r: 0 }, hex(1, 0));
    const d = s.demons.find((x) => x.id === id)!;
    const why = explainDemon(s, d);
    expect(why.kind).toBe('hunt');
    if (why.kind !== 'hunt') return;
    expect(why.scent.total).toBe(4);
    expect(why.scent.parts.map((p) => p.value)).toEqual([1, 3]);
    expect(why.reach).toBe(noticeRange(s, 4));
    expect(why.distance).toBe(5);
    s.units = {};
    expect(explainDemon(s, d).kind).toBe('drift');
  });
});
