import { describe, expect, it } from 'vitest';
import {
  applyMatchCommand,
  applyOwCommand,
  canPact,
  DEMON,
  dist,
  type MatchState,
  newMatch,
  type OwState,
  PACT_COST,
  summonDemon,
  unitDef,
} from '../src/index.ts';

const sovOf = (s: OwState, p: string) =>
  Object.values(s.units).find((u) => u.owner === p && unitDef(u).sovereign)!;
const endRound = (m: MatchState) => {
  for (const cmd of [
    { type: 'enterHell' },
    { type: 'endTurn' },
    { type: 'enterHell' },
    { type: 'endTurn' },
  ] as const) {
    const r = applyMatchCommand(m, cmd, { inPlace: true });
    if (!r.ok) throw new Error(r.error);
  }
};

describe('Overworld demons', () => {
  it('a loose demon smashes the nearest thing it senses after its releaser’s turn', () => {
    const m = newMatch({ seed: 'dm', factions: { p1: 'concord', p2: 'cinder' } });
    const s = m.ow;
    const sov = sovOf(s, 'p2');
    const d = summonDemon(s, { x: sov.pos.x - 200, y: sov.pos.y }, 'p1', [])!;
    expect(d.owner).toBe(DEMON);
    const hpBefore = Object.fromEntries(Object.values(s.units).map((u) => [u.id, u.hp]));
    const r = applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
    if (!r.ok) throw new Error(r.error);
    const hit = r.events.find((e) => e.t === 'attacked' && e.attackerId === d.id);
    expect(hit).toBeDefined();
    if (hit?.t === 'attacked' && s.units[hit.targetId])
      expect(s.units[hit.targetId]!.hp).toBeLessThan(hpBefore[hit.targetId]!);
    // It doesn't act after the other player's turn.
    const r2 = applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
    if (!r2.ok) throw new Error(r2.error);
    expect(r2.events.some((e) => 'attackerId' in e && e.attackerId === d.id)).toBe(false);
  });

  it('with nothing in sight it lumbers toward the biggest army', () => {
    const m = newMatch({ seed: 'dm2', factions: { p1: 'concord', p2: 'cinder' } });
    const s = m.ow;
    const d = summonDemon(s, { x: s.map.width / 2, y: 100 }, 'p1', [])!;
    const start = { ...d.pos };
    const centroid = (p: string) => {
      const us = Object.values(s.units).filter((u) => u.owner === p);
      return {
        x: us.reduce((t, u) => t + u.pos.x, 0) / us.length,
        y: us.reduce((t, u) => t + u.pos.y, 0) / us.length,
      };
    };
    const target = centroid(
      Object.values(s.units).filter((u) => u.owner === 'p1').length >=
        Object.values(s.units).filter((u) => u.owner === 'p2').length
        ? 'p1'
        : 'p2',
    );
    applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
    expect(dist(s.units[d.id]!.pos, target)).toBeLessThan(dist(start, target));
  });

  it('a demon that kills a Sovereign ends the game for that player', () => {
    const m = newMatch({ seed: 'dm3', factions: { p1: 'concord', p2: 'cinder' } });
    const s = m.ow;
    const sov = sovOf(s, 'p1');
    sov.hp = 1;
    // Clear the Sovereign's guard so it's the nearest target.
    for (const u of Object.values(s.units)) if (u.owner === 'p1' && u.id !== sov.id) delete s.units[u.id];
    for (const b of Object.values(s.buildings)) if (b.owner === 'p1') delete s.buildings[b.id];
    summonDemon(s, { x: sov.pos.x + 80, y: sov.pos.y }, 'p1', []);
    applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
    expect(s.status).toBe('ended');
    expect(s.winner).toBe('p2');
  });

  it('a fallen gate raises a demon in the Overworld for its owner', () => {
    const m = newMatch({ seed: 'dm4', factions: { p1: 'concord', p2: 'cinder' } });
    const gate = m.hell.gates.find((g) => g.owner === 'p1')!;
    // A demon right on the gate's doorstep, and the gate one hit from falling.
    gate.seal = 1;
    m.hell.demons[0]!.hex = { q: gate.hex.q + 2, r: gate.hex.r };
    // (Demons only hunt near their lair: give this one a lair by the gate.)
    m.hell.demons[0]!.lair = { q: gate.hex.q + 2, r: gate.hex.r };
    // A Delver on the gate draws the demon onto it.
    let r = applyMatchCommand(m, { type: 'enterHell' }, { inPlace: true });
    if (!r.ok) throw new Error(r.error);
    r = applyMatchCommand(
      m,
      { type: 'hell', cmd: { type: 'spawn', kind: 'delver', hex: gate.hex } },
      { inPlace: true },
    );
    if (!r.ok) throw new Error(r.error);
    r = applyMatchCommand(m, { type: 'endTurn' }, { inPlace: true });
    if (!r.ok) throw new Error(r.error);

    const risen = r.owEvents.some((e) => e.t === 'demonRisen');
    expect(risen).toBe(true);
    const d = Object.values(m.ow.units).find((u) => u.owner === DEMON)!;
    expect(d.demon?.releasedBy).toBe('p1');
  });
});

describe('Pact of Embers', () => {
  function setup() {
    const m = newMatch({ seed: 'pact', factions: { p1: 'cinder', p2: 'concord' } });
    const rift = m.ow.map.rifts[0]!;
    m.ow.buildings.anc = {
      id: 'anc',
      owner: 'p1',
      defId: 'cin-riftAnchor',
      pos: rift,
      hp: 20,
      remaining: 0,
      trainedThisTurn: false,
    };
    m.ow.mana.p1 = PACT_COST + 5;
    const gate = m.hell.gates.find((g) => g.owner === 'p1')!;
    const demon = m.hell.demons.find((d) => d.kind === 'resident')!;
    demon.hex = { q: gate.hex.q + 1, r: gate.hex.r };
    return { m, demon };
  }

  it('only Cinder, only with a finished Anchor, the mana, and a demon by a gate', () => {
    const { m } = setup();
    expect(canPact(m, 'p1')).toMatchObject({ anchorId: 'anc' });
    m.ow.mana.p1 = 1;
    expect(canPact(m, 'p1')).toBe(`needs ${PACT_COST} mana`);
    const other = newMatch({ seed: 'pact', factions: { p1: 'concord', p2: 'cinder' } });
    expect(canPact(other, 'p1')).toBe('only the Cinder Throne can make the Pact');
  });

  it('drags the demon up to the Anchor under Cinder command for 3 turns, then it breaks free; killed, it goes home', () => {
    const { m, demon } = setup();
    const hellBefore = m.hell.demons.length;
    const r = applyMatchCommand(m, { type: 'pact' }, { inPlace: true });
    if (!r.ok) throw new Error(r.error);
    expect(m.hell.demons.some((d) => d.id === demon.id)).toBe(false);
    expect(m.hell.demons.length).toBe(hellBefore - 1);
    expect(m.ow.mana.p1).toBe(5);
    const d = Object.values(m.ow.units).find((u) => u.pact)!;
    expect(d.owner).toBe('p1');
    expect(dist(d.pos, m.ow.map.rifts[0]!)).toBeLessThan(120);
    // Cinder commands it: it can move now.
    expect(
      applyMatchCommand(
        m,
        { type: 'ow', cmd: { type: 'move', unitId: d.id, to: { x: d.pos.x - 60, y: d.pos.y } } },
        { inPlace: true },
      ).ok,
    ).toBe(true);
    // Only one at a time.
    m.ow.mana.p1 = 100;
    expect(canPact(m, 'p1')).toBe('you already command a demon');
    endRound(m);
    endRound(m);
    expect(m.ow.units[d.id]!.owner).toBe('p1');
    endRound(m);
    expect(m.ow.units[d.id]!.owner).toBe(DEMON);
    expect(m.ow.units[d.id]!.demon?.releasedBy).toBe('p1');
    // Slay it (by hand, for the test): it returns to its lair in Hell.
    m.ow.units[d.id]!.hp = 1;
    const foe = Object.values(m.ow.units).find(
      (u) => u.owner === 'p1' && !unitDef(u).sovereign && unitDef(u).attack > 0,
    )!;
    foe.pos = { x: m.ow.units[d.id]!.pos.x + 45, y: m.ow.units[d.id]!.pos.y };
    foe.hasAttacked = false;
    const k = applyMatchCommand(
      m,
      { type: 'ow', cmd: { type: 'attack', unitId: foe.id, targetId: d.id } },
      { inPlace: true },
    );
    if (!k.ok) throw new Error(k.error);
    expect(m.ow.units[d.id]).toBeUndefined();
    expect(k.owEvents.some((e) => e.t === 'demonSlain' && e.lair)).toBe(true);
    expect(
      m.hell.demons.some(
        (x) =>
          x.kind === 'resident' &&
          x.lair &&
          demon.lair &&
          x.lair.q === demon.lair.q &&
          x.lair.r === demon.lair.r &&
          x.id !== demon.id,
      ),
    ).toBe(true);
  });
});
