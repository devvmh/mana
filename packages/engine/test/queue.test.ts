import { describe, expect, it } from 'vitest';
import { applyOwCommand, dist, newMatch, type OwState, unitDef } from '../src/index.ts';

/** End p1's turn and p2's, returning p1's events from its end of turn. */
function round(s: OwState) {
  const r = applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
  if (!r.ok) throw new Error(r.error);
  const r2 = applyOwCommand(s, { type: 'endTurn' }, { inPlace: true });
  if (!r2.ok) throw new Error(r2.error);
  return r.events;
}

const builderOf = (s: OwState, p = 'p1') =>
  Object.values(s.units).find((u) => u.owner === p && unitDef(u).builder)!;

describe('queued builds', () => {
  it('a builder walks over several turns and starts building the turn it arrives', () => {
    const s = newMatch({ seed: 'q', factions: { p1: 'concord', p2: 'cinder' } }).ow;
    s.mana.p1 = 50;
    const b = builderOf(s);
    const site = { x: b.pos.x + 20, y: b.pos.y - 520 };
    const r = applyOwCommand(
      s,
      { type: 'queue', unitId: b.id, defId: 'sky-barracks', pos: site },
      { inPlace: true },
    );
    if (!r.ok) throw new Error(r.error);
    expect(s.units[b.id]!.queued).toMatchObject({ defId: 'sky-barracks' });
    expect(s.units[b.id]!.order).toBeDefined();
    // Nothing paid yet.
    expect(s.mana.p1).toBe(50);
    let started = -1;
    for (let i = 0; i < 6 && started < 0; i++) {
      const events = round(s);
      if (events.some((e) => e.t === 'buildStarted')) started = i;
    }
    expect(started).toBeGreaterThan(0); // more than one turn's walk
    const built = Object.values(s.buildings).find((x) => x.defId === 'sky-barracks')!;
    expect(dist(built.pos, site)).toBeLessThan(1);
    expect(s.units[b.id]!.queued).toBeUndefined();
    expect(s.units[b.id]!.order).toBeUndefined();
  });

  it('waits for the mana, then builds', () => {
    const s = newMatch({ seed: 'q2', factions: { p1: 'concord', p2: 'cinder' } }).ow;
    const b = builderOf(s);
    s.mana.p1 = 0;
    const site = { x: b.pos.x + 20, y: b.pos.y - 300 };
    const q = applyOwCommand(
      s,
      { type: 'queue', unitId: b.id, defId: 'sky-barracks', pos: site },
      { inPlace: true },
    );
    if (!q.ok) throw new Error(q.error);
    round(s);
    round(s);
    expect(Object.values(s.buildings).some((x) => x.defId === 'sky-barracks')).toBe(false);
    expect(s.units[b.id]!.queued).toBeDefined();
    s.mana.p1 = 50;
    const events = round(s);
    expect(events.some((e) => e.t === 'buildStarted')).toBe(true);
  });

  it('gives up if the site is taken, and a manual move cancels it', () => {
    const s = newMatch({ seed: 'q3', factions: { p1: 'concord', p2: 'cinder' } }).ow;
    s.mana.p1 = 50;
    const b = builderOf(s);
    const rift = s.map.rifts[0]!;
    expect(
      applyOwCommand(s, { type: 'queue', unitId: b.id, defId: 'sky-riftStone', pos: rift }, { inPlace: true })
        .ok,
    ).toBe(true);
    // Someone else builds on the rift first.
    s.buildings.x = {
      id: 'x',
      owner: 'p2',
      defId: 'cin-riftStone',
      pos: rift,
      hp: 10,
      remaining: 0,
      trainedThisTurn: false,
    };
    const events = round(s);
    expect(events.some((e) => e.t === 'queueDropped')).toBe(true);
    expect(s.units[b.id]!.queued).toBeUndefined();

    delete s.buildings.x;
    expect(
      applyOwCommand(s, { type: 'queue', unitId: b.id, defId: 'sky-riftStone', pos: rift }, { inPlace: true })
        .ok,
    ).toBe(true);
    const u = s.units[b.id]!;
    expect(
      applyOwCommand(
        s,
        { type: 'move', unitId: b.id, to: { x: u.pos.x - 30, y: u.pos.y } },
        { inPlace: true },
      ).ok,
    ).toBe(true);
    expect(s.units[b.id]!.queued).toBeUndefined();
  });

  it('refuses a site that could never work', () => {
    const s = newMatch({ seed: 'q4', factions: { p1: 'concord', p2: 'cinder' } }).ow;
    const b = builderOf(s);
    const r = applyOwCommand(s, {
      type: 'queue',
      unitId: b.id,
      defId: 'sky-riftStone',
      pos: { x: 300, y: 300 },
    });
    expect(r).toMatchObject({ ok: false, error: 'must be built on a rift site' });
  });

  it('an Elder walks to the spot and calls up the unit there', () => {
    const s = newMatch({ seed: 'q5', factions: { p1: 'thornwild', p2: 'concord' } }).ow;
    s.mana.p1 = 50;
    const elder =
      Object.values(s.units).find(
        (u) => u.owner === 'p1' && (unitDef(u).trains ?? []).length > 0 && !unitDef(u).sovereign,
      ) ?? Object.values(s.units).find((u) => u.owner === 'p1' && unitDef(u).sovereign)!;
    const defId = unitDef(elder).trains![0]!;
    const to = { x: elder.pos.x + 10, y: elder.pos.y - 400 };
    const r = applyOwCommand(s, { type: 'queue', unitId: elder.id, defId, pos: to }, { inPlace: true });
    if (!r.ok) throw new Error(r.error);
    let called = null;
    for (let i = 0; i < 6 && !called; i++) called = round(s).find((e) => e.t === 'called') ?? null;
    expect(called).not.toBeNull();
    expect(dist(s.units[elder.id]!.pos, to)).toBeLessThan(30);
  });
});
