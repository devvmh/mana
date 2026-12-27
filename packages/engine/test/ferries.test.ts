import { describe, expect, it } from 'vitest';
import {
  aboard,
  applyOwCommand,
  attackableTargets,
  canBoard,
  exactClearance,
  newMatch,
  type OwCommand,
  type OwState,
  type OwUnit,
  UNIT_DEFS,
  unloadSpots,
  OW_MAPS,
  planBridge,
  canTrain,
  dist,
  fromSheet,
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

const ok = (s: OwState, cmd: OwCommand) => {
  const r = applyOwCommand(s, cmd);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

/** A boat on the river (y 610 on the map sheet), with a spot on the west bank beside it. */
function river(f1: string, boat: string) {
  const m = newMatch({ seed: 'ferry', factions: { p1: f1, p2: 'thornwild' } });
  const s = m.ow;
  s.units = {};
  s.buildings = {};
  s.activePlayer = 'p1';
  const { y } = fromSheet(0, 610);
  let x = fromSheet(900, 0).x;
  while (exactClearance(s.map, { x, y }, 'naval') < 20 && x < s.map.width) x += 2;
  const c = put(s, boat, 'p1', x + 4, y);
  let bx = x - 34;
  while (exactClearance(s.map, { x: bx, y }, 'ground') < 12 && bx > 0) bx -= 2;
  return { s, c, bank: { x: bx, y } };
}

describe('ferries', () => {
  it('a Raft carries five, no more, and all drown if it sinks', () => {
    const { s, c, bank } = river('cinder', 'cin-raft');
    let st = s;
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const t = put(st, 'cin-thrall', 'p1', bank.x, bank.y + (i - 1.5) * 4);
      if (i < 5) {
        expect(canBoard(st, t.id, c.id)).toBeNull();
        st = ok(st, { type: 'board', unitId: t.id, carrierId: c.id });
        ids.push(t.id);
      } else expect(canBoard(st, t.id, c.id)).toBe('Raft is full');
    }
    expect(aboard(st.units[c.id]!).map((r) => r.id)).toEqual(ids);
    // Unload the second one by name; the others stay aboard.
    const spot = unloadSpots(st, c.id, ids[1]!)[0]!;
    st = ok(st, { type: 'unload', carrierId: c.id, to: spot, riderId: ids[1]! });
    expect(st.units[ids[1]!]).toBeDefined();
    const rest = ids.filter((_, i) => i !== 1);
    expect(aboard(st.units[c.id]!).map((r) => r.id)).toEqual(rest);
    // Sink it: everyone still aboard drowns.
    const foe = put(st, 'thorn-thresher', 'p2', st.units[c.id]!.pos.x + 30, st.units[c.id]!.pos.y);
    st.units[c.id]!.hp = 1;
    st.activePlayer = 'p2';
    const r = applyOwCommand(st, { type: 'attack', unitId: foe.id, targetId: c.id });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const drowned = r.events.filter((e) => e.t === 'drowned').map((e) => (e as { unitId: string }).unitId);
    expect(drowned.sort()).toEqual([...rest].sort());
    expect(r.state.units[ids[0]!]).toBeUndefined();
  });

  it("a Galley's riders fight from its deck, once each, with their own range; strikes back hit the Galley", () => {
    const { s, c, bank } = river('concord', 'sky-galley');
    let st = s;
    const bow = put(st, 'sky-longbow', 'p1', bank.x, bank.y - 4);
    const spear = put(st, 'sky-spearman', 'p1', bank.x, bank.y + 4);
    st = ok(st, { type: 'board', unitId: bow.id, carrierId: c.id });
    st = ok(st, { type: 'board', unitId: spear.id, carrierId: c.id });
    // The Ferry has no weapon of its own, but the Longbowman reaches 240 from its hull.
    expect(UNIT_DEFS['sky-galley']!.attack).toBe(0);
    const ferry = st.units[c.id]!;
    const far = put(
      st,
      'thorn-wolfkin',
      'p2',
      ferry.pos.x + UNIT_DEFS['sky-galley']!.radius + 200,
      ferry.pos.y,
    );
    expect(attackableTargets(st, ferry).map((t) => t.id)).toEqual([far.id]);
    const r = applyOwCommand(st, { type: 'attack', unitId: c.id, targetId: far.id });
    expect(r.ok ? 'ok' : r.error).toBe('ok');
    if (!r.ok) return;
    const hit = r.events.find((e) => e.t === 'attacked');
    expect(hit).toMatchObject({ attackerId: c.id, riderId: bow.id });
    // The bow has fired; the Spearman can't reach that far, so nothing is left to shoot at.
    expect(aboard(r.state.units[c.id]!).find((u) => u.id === bow.id)!.hasAttacked).toBe(true);
    expect(attackableTargets(r.state, r.state.units[c.id]!)).toEqual([]);
    // A foe right alongside: the Spearman strikes, and the counter lands on the Ferry.
    const st2 = r.state;
    const near = put(st2, 'thorn-thresher', 'p2', st2.units[c.id]!.pos.x + 34, st2.units[c.id]!.pos.y);
    const r2 = applyOwCommand(st2, { type: 'attack', unitId: c.id, targetId: near.id });
    expect(r2.ok ? 'ok' : r2.error).toBe('ok');
    if (!r2.ok) return;
    const hit2 = r2.events.find((e) => e.t === 'attacked') as { riderId?: string; retaliation: number };
    expect(hit2.riderId).toBe(spear.id);
    expect(hit2.retaliation).toBeGreaterThan(0);
    expect(r2.state.units[c.id]!.hp).toBe(UNIT_DEFS['sky-galley']!.hp - hit2.retaliation);
    expect(aboard(r2.state.units[c.id]!).find((u) => u.id === spear.id)!.hp).toBe(
      UNIT_DEFS['sky-spearman']!.hp,
    );
  });

  it('reads an old save with a single rider', () => {
    const { s, c, bank } = river('cinder', 'cin-raft');
    const t = put(s, 'cin-thrall', 'p1', bank.x, bank.y);
    delete s.units[t.id];
    (c as unknown as { cargo: OwUnit }).cargo = t;
    expect(aboard(c).map((r) => r.id)).toEqual([t.id]);
    const st = ok(s, { type: 'unload', carrierId: c.id, to: bank });
    expect(st.units[t.id]).toBeDefined();
    expect(st.units[c.id]!.cargo).toBeUndefined();
  });
});

describe('bridges launch boats', () => {
  it('with no far bank in reach, a bridge is a pier; once up, it launches a Raft', () => {
    const m = newMatch({
      seed: 'pier',
      factions: { p1: 'cinder', p2: 'concord' },
      map: OW_MAPS['twin-isles']!,
    });
    const s = m.ow;
    s.activePlayer = 'p1';
    s.mana.p1 = 50;
    const builder = Object.values(s.units).find((u) => u.owner === 'p1' && UNIT_DEFS[u.defId]!.builder)!;
    // Walk west from the builder to the island's shore, then 60 out to sea.
    let x = builder.pos.x;
    const y = builder.pos.y;
    while (exactClearance(s.map, { x, y }, 'ground') >= 0 && x > 0) x -= 2;
    const at = { x: x - 60, y };
    const span = planBridge(s.map, at);
    expect(span).not.toBeNull();
    expect(dist(span!.b, at)).toBeLessThan(1);
    builder.pos = { x: x + 20, y };
    const st = ok(s, { type: 'build', unitId: builder.id, defId: 'cin-bridge', pos: at });
    const pier = Object.values(st.buildings).find((b) => b.defId === 'cin-bridge')!;
    pier.remaining = 0;
    expect(canTrain(st, pier.id, 'cin-raft')).toBeNull();
    const st2 = ok(st, { type: 'train', buildingId: pier.id, defId: 'cin-raft' });
    expect(Object.values(st2.units).some((u) => u.defId === 'cin-raft')).toBe(true);
  });
});
