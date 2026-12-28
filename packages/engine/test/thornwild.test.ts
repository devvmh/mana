import { describe, expect, it } from 'vitest';
import {
  addOwUnit,
  RITE_COST,
  applyHellCommand,
  applyMatchCommand,
  applyOwCommand,
  attackableTargets,
  calledCost,
  camouflaged,
  canTrainFrom,
  hiddenFrom,
  seenBy,
  viewForMatch,
  inForest,
  OW_MAPS,
  previewAttack,
  gateMoves,
  heldRifts,
  newMatch,
  type MatchState,
  type OwCommand,
  type OwState,
  type OwUnit,
  UNIT_DEFS,
  fromSheet,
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

/** A Thornwild match, with an Elder beside the Elder Mother (a real game starts without one). */
const match = (): MatchState => {
  const m = newMatch({ seed: 'tw', factions: { p1: 'thornwild', p2: 'concord' } });
  const mom = Object.values(m.ow.units).find((u) => u.defId === 'thorn-sovereign')!;
  addOwUnit(m.ow, 'p1', 'thorn-elder', { x: mom.pos.x, y: mom.pos.y + 40 });
  return m;
};
const ow = (m: MatchState, cmd: Exclude<OwCommand, { type: 'endTurn' }>) => {
  const r = applyMatchCommand(m, { type: 'ow', cmd });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const mother = (m: MatchState) => Object.values(m.ow.units).find((u) => u.defId === 'thorn-sovereign')!;

describe('Thornwild in the Overworld', () => {
  it('starts with no buildings at all', () => {
    const m = match();
    expect(Object.values(m.ow.buildings).filter((b) => b.owner === 'p1')).toHaveLength(0);
  });

  it('Elders call up units beside themselves for their action, at their plain cost', () => {
    let m = match();
    m.ow.mana.p1 = 50;
    const mom = mother(m);
    const caller = Object.values(m.ow.units).find((u) => u.defId === 'thorn-elder')!;
    // The Elder Mother calls up only Elders, Treewalkers and Stormcrows; Elders call the rest.
    expect(
      applyMatchCommand(m, { type: 'ow', cmd: { type: 'trainFrom', unitId: mom.id, defId: 'thorn-wolfkin' } })
        .ok,
    ).toBe(false);
    expect(calledCost('thorn-wolfkin')).toBe(UNIT_DEFS['thorn-wolfkin']!.cost);
    const before = m.ow.mana.p1!;
    const r = ow(m, { type: 'trainFrom', unitId: caller.id, defId: 'thorn-wolfkin' });
    m = r.state;
    expect(m.ow.mana.p1).toBe(before - UNIT_DEFS['thorn-wolfkin']!.cost);
    const called = r.owEvents.find((e) => e.t === 'called');
    expect(called).toBeDefined();
    const nu = m.ow.units[(called as { unitId: string }).unitId]!;
    expect(Math.hypot(nu.pos.x - caller.pos.x, nu.pos.y - caller.pos.y)).toBeLessThan(80);
    // One call per trainer per turn; an Elder can't call up another Elder.
    expect(
      applyMatchCommand(m, {
        type: 'ow',
        cmd: { type: 'trainFrom', unitId: caller.id, defId: 'thorn-wolfkin' },
      }).ok,
    ).toBe(false);
    const elder = Object.values(m.ow.units).find((u) => u.defId === 'thorn-elder')!;
    expect(
      applyMatchCommand(m, { type: 'ow', cmd: { type: 'trainFrom', unitId: elder.id, defId: 'thorn-elder' } })
        .ok,
    ).toBe(false);
  });

  it('a unit on a rift at turn start claims it (no mana); the claim lasts until an enemy stomps it', () => {
    let s = match().ow;
    const rift = s.map.rifts[0]!;
    put(s, 'thorn-wolfkin', 'p1', rift.x + 20, rift.y);
    const end = () => {
      const r = applyOwCommand(s, { type: 'endTurn' });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      return r.events;
    };
    end(); // p1 → p2
    expect(heldRifts(s, 'p1')).toHaveLength(0);
    const events = end(); // p2 → p1: p1's turn starts with the wolf on the rift
    expect(events).toContainEqual({ t: 'riftClaimed', owner: 'p1', pos: rift });
    expect(events.some((e) => e.t === 'income')).toBe(false);
    // The wolf can leave and the claim stays.
    const wolf = Object.values(s.units).find(
      (u) => u.defId === 'thorn-wolfkin' && u.owner === 'p1' && Math.abs(u.pos.x - rift.x) < 30,
    )!;
    wolf.pos = { x: 300, y: 300 };
    end();
    end();
    expect(heldRifts(s, 'p1')).toHaveLength(1);
    // A Concord spearman ends its turn on it: the claim breaks.
    end();
    put(s, 'sky-spearman', 'p2', rift.x - 25, rift.y);
    expect(end()).toContainEqual({ t: 'claimBroken', owner: 'p1', pos: rift });
    expect(heldRifts(s, 'p1')).toHaveLength(0);
  });

  it('Forage: an Elder in a forest adds half a Hell Food this turn', () => {
    let m = match();
    const elder = Object.values(m.ow.units).find((u) => u.defId === 'thorn-elder')!;
    elder.pos = fromSheet(740, 360); // inside River Crossing's west forest
    const food = m.hell.players.p1!.food;
    m = ow(m, { type: 'forage', unitId: elder.id }).state;
    expect(m.hell.players.p1!.food).toBe(food + 0.5);
    expect(applyMatchCommand(m, { type: 'ow', cmd: { type: 'forage', unitId: elder.id } }).ok).toBe(false);
  });

  it('the Rite raises a second (wandering) gate; enemies standing on it break it', () => {
    let m = match();
    const mom = mother(m);
    const rift = m.ow.map.rifts[0]!;
    mom.pos = { x: rift.x + 10, y: rift.y };
    m.ow.claims = [{ owner: 'p1', pos: rift }];
    m.ow.mana.p1 = 30;
    const gates = () => m.hell.gates.filter((g) => g.owner === 'p1');
    expect(gates()).toHaveLength(1);
    m = ow(m, { type: 'rite', unitId: mom.id }).state;
    expect(m.ow.mana.p1).toBe(30 - RITE_COST);
    expect(gates()).toHaveLength(2);
    expect(gates().every((g) => g.mobile)).toBe(true);
    // Concord walks onto it and ends its turn there.
    m.ow.activePlayer = 'p2';
    m.ow.units[mom.id]!.pos = { x: 200, y: 800 };
    put(m.ow, 'sky-spearman', 'p2', rift.x, rift.y + 20);
    const r = applyOwCommand(m.ow, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    expect(r.events.some((e) => e.t === 'riteBroken')).toBe(true);
    expect(r.state.rites).toHaveLength(0);
  });
});

describe('the Wandering Gate', () => {
  it('a Gate-Shade steps 1 hex a turn and reforms at home after an overrun', () => {
    const m = match();
    const s = m.hell;
    const g = s.gates.find((x) => x.owner === 'p1')!;
    expect(g.mobile).toBe(true);
    const step = gateMoves(s, g)[0]!;
    let r = applyHellCommand(s, { type: 'moveGate', gateId: g.id, to: step });
    if (!r.ok) throw new Error(r.error);
    const moved = r.state.gates.find((x) => x.id === g.id)!;
    expect(moved.hex).toEqual(step);
    expect(gateMoves(r.state, moved)).toHaveLength(0);
    // Overrun: it reforms at home.
    moved.reopenTurn = r.state.turn + 1;
    r = applyHellCommand(r.state, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    r = applyHellCommand(r.state, { type: 'endTurn' });
    if (!r.ok) throw new Error(r.error);
    const back = r.state.gates.find((x) => x.id === g.id)!;
    expect(back.reopenTurn).toBeNull();
    expect(back.hex).toEqual(g.home);
    // Concord's gate doesn't wander.
    expect(s.gates.find((x) => x.owner === 'p2')!.mobile).toBeFalsy();
  });
});

describe('Treewalker: camouflage and forest ambush', () => {
  // A clear forest spot on River Crossing, with open ground 150 to its left.
  const setup = () => {
    const s = match().ow;
    s.units = {};
    s.buildings = {};
    const tree = Object.values(match().ow.units).find(
      (u) => u.defId === 'thorn-treewalker' && u.owner === 'p1',
    )!;
    const t = put(s, 'thorn-treewalker', 'p1', tree.pos.x, tree.pos.y);
    return { s, t };
  };

  it('starts in a forest on its own half, nearest the enemy, on every map', () => {
    for (const map of Object.values(OW_MAPS)) {
      const m = newMatch({ seed: 'f', factions: { p1: 'thornwild', p2: 'thornwild' }, map });
      for (const p of ['p1', 'p2']) {
        const t = Object.values(m.ow.units).find((u) => u.owner === p && u.defId === 'thorn-treewalker')!;
        const own = m.ow.map.starts[p === 'p1' ? 0 : 1]!;
        const other = m.ow.map.starts[p === 'p1' ? 1 : 0]!;
        expect(inForest(map, t.pos), `${map.id} ${p}`).toBe(true);
        expect(Math.hypot(t.pos.x - own.x, t.pos.y - own.y)).toBeLessThan(
          Math.hypot(t.pos.x - other.x, t.pos.y - other.y),
        );
      }
    }
  });

  it('in a forest, it can only be attacked from within 80', () => {
    const { s, t } = setup();
    expect(camouflaged(s, t)).toBe(true);
    s.activePlayer = 'p2';
    // A Longbow (range 240) in range but 150 away can't see it...
    const far = put(s, 'sky-longbow', 'p2', t.pos.x, t.pos.y + 150 + 16 + 12);
    expect(attackableTargets(s, far).map((x) => x.id)).not.toContain(t.id);
    // ...one within 80 can.
    const near = put(s, 'sky-longbow', 'p2', t.pos.x, t.pos.y - (60 + 16 + 12));
    expect(attackableTargets(s, near).map((x) => x.id)).toContain(t.id);
    // Out of the forest, it's an ordinary target.
    t.pos = { x: 300, y: 300 };
    far.pos = { x: 300, y: 300 + 150 + 28 };
    expect(inForest(s.map, t.pos)).toBe(false);
    expect(attackableTargets(s, far).map((x) => x.id)).toContain(t.id);
  });

  it('attacking from a forest draws no retaliation; from open ground it does', () => {
    const { s, t } = setup();
    s.activePlayer = 'p1';
    const foe = put(s, 'sky-spearman', 'p2', t.pos.x + 16 + 12 + 4, t.pos.y);
    expect(previewAttack(s, t, foe.id)!.retaliation).toBe(0);
    t.pos = { x: 300, y: 300 };
    foe.pos = { x: 332, y: 300 };
    expect(previewAttack(s, t, foe.id)!.retaliation).toBeGreaterThan(0);
  });

  it('is hidden from the enemy until one comes close, it strikes, or it leaves the trees', () => {
    const { s, t } = setup();
    const far = put(s, 'sky-longbow', 'p2', t.pos.x, t.pos.y + 150 + 16 + 12);
    expect(hiddenFrom(s, t, 'p2')).toBe(true);
    expect(hiddenFrom(s, t, 'p1')).toBe(false);
    expect(seenBy(s, 'p2').units[t.id]).toBeUndefined();
    expect(seenBy(s, 'p2').units[far.id]).toBeDefined();
    // An enemy within 80 spots it.
    const near = put(s, 'sky-spearman', 'p2', t.pos.x + 16 + 12 + 4, t.pos.y);
    expect(hiddenFrom(s, t, 'p2')).toBe(false);
    // Ambushing gives it away, until it moves again.
    s.activePlayer = 'p1';
    const r = applyOwCommand(s, { type: 'attack', unitId: t.id, targetId: near.id });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.state;
    const t2 = after.units[t.id]!;
    expect(t2.revealed).toBe(true);
    delete after.units[near.id];
    expect(hiddenFrom(after, t2, 'p2')).toBe(false);
    // Out in the open, it's always seen.
    t.pos = { x: 300, y: 300 };
    expect(hiddenFrom(s, t, 'p2')).toBe(false);
  });

  it('online, the other player is never sent a hidden Treewalker', () => {
    const m = match();
    const t = Object.values(m.ow.units).find((u) => u.defId === 'thorn-treewalker' && u.owner === 'p1')!;
    expect(viewForMatch(m, 'p2').ow.units[t.id]).toBeUndefined();
    expect(viewForMatch(m, 'p1').ow.units[t.id]).toBeDefined();
  });
});

describe('placing new units', () => {
  it('a mobile trainer can put its unit where you choose, within reach and on clear ground', () => {
    const m = match();
    const s = m.ow;
    s.activePlayer = 'p1';
    s.mana.p1 = 100;
    const elder = Object.values(s.units).find((u) => u.defId === 'thorn-elder' && u.owner === 'p1')!;
    const far = { x: elder.pos.x, y: elder.pos.y - 400 };
    expect(canTrainFrom(s, elder.id, 'thorn-wolfkin', far)).toBe('too far from where it is trained');
    const spots = [
      { x: elder.pos.x, y: elder.pos.y - 60 },
      { x: elder.pos.x + 60, y: elder.pos.y },
      { x: elder.pos.x, y: elder.pos.y + 60 },
      { x: elder.pos.x - 60, y: elder.pos.y },
    ];
    const at = spots.find((p) => canTrainFrom(s, elder.id, 'thorn-wolfkin', p) === null)!;
    expect(at).toBeDefined();
    const r = applyOwCommand(s, { type: 'trainFrom', unitId: elder.id, defId: 'thorn-wolfkin', pos: at });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const nu = Object.values(r.state.units).find((u) => !s.units[u.id])!;
    expect(nu.pos).toEqual(at);
    // On top of another unit: no room.
    expect(canTrainFrom(s, elder.id, 'thorn-wolfkin', elder.pos)).toBe('no room there');
  });
});
