import { applyOwCommand, newMatchOverworld, type OwState, unitDef } from '@mana/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwAnimator } from '../src/overworld/anim.ts';

let clock = 1000;
vi.stubGlobal('performance', { now: () => clock * 1000 });
afterEach(() => (clock = 1000));

/** Move the unit somewhere reachable, right of where it stands. */
const moveRight = (s: OwState, id: string) => {
  const u = s.units[id]!;
  for (const dy of [0, 40, -40, 80, -80])
    for (const dx of [120, 90, 60]) {
      const r = applyOwCommand(s, { type: 'move', unitId: id, to: { x: u.pos.x + dx, y: u.pos.y + dy } });
      if (r.ok) return { r, to: { x: u.pos.x + dx, y: u.pos.y + dy } };
    }
  throw new Error('nowhere to move');
};

const setup = (defId = 'thorn-spitter') => {
  const s = newMatchOverworld({ seed: 'anim', factions: { p1: 'thornwild', p2: 'cinder' } }) as OwState;
  const u = Object.values(s.units).find((x) => x.owner === 'p1' && x.defId === defId)!;
  return { s, u };
};

describe('Overworld animator', () => {
  it('walks a moved unit from its old spot to the new one, then rests there', () => {
    const { s, u } = setup();
    const { r, to } = moveRight(s, u.id);
    if (!r.ok) throw new Error(r.error);
    const a = new OwAnimator();
    a.enabled = true;
    a.feed(r.events, s, r.state);
    const moved = r.state.units[u.id]!;
    expect(a.pose(moved, clock).pos).toEqual(u.pos); // just started: still at the old spot
    const mid = a.pose(moved, clock + 0.15).pos;
    expect(mid.x).toBeGreaterThan(u.pos.x);
    expect(mid.x).toBeLessThan(to.x);
    expect(a.busy(clock + 0.15)).toBe(true);
    expect(a.pose(moved, clock + 5).pos).toEqual(moved.pos);
    expect(a.busy(clock + 5)).toBe(false);
    expect(a.pose(moved, clock + 5).facing).toBe(1); // walked right
  });

  it('leaves a fading ghost for a unit killed in a strike, after the blow lands', () => {
    const { s, u } = setup('thorn-treewalker'); // melee, so it lunges
    const foe = Object.values(s.units).find((x) => x.owner === 'p2' && !unitDef(x).sovereign)!;
    const after = structuredClone(s);
    delete after.units[foe.id];
    const a = new OwAnimator();
    a.enabled = true;
    a.feed(
      [
        {
          t: 'attacked',
          attackerId: u.id,
          targetId: foe.id,
          damage: 99,
          killed: true,
          retaliation: 0,
          attackerKilled: false,
        },
      ],
      s,
      after,
    );
    expect(a.ghosts).toHaveLength(1);
    const g = a.ghosts[0]!;
    expect(a.ghostAlpha(g, clock)).toBe(1); // not hit yet
    expect(a.ghostAlpha(g, g.t0 + 0.35)).toBeGreaterThan(0);
    expect(a.ghostAlpha(g, g.t0 + 5)).toBeNull();
    // melee: the attacker lunges toward the target
    const mid = a.pose(u, clock + 0.16);
    expect(Math.sign(mid.dx)).toBe(Math.sign(foe.pos.x - u.pos.x));
  });

  it('does nothing with reduced motion', () => {
    const { s, u } = setup();
    const { r } = moveRight(s, u.id);
    if (!r.ok) throw new Error(r.error);
    const a = new OwAnimator();
    a.enabled = false;
    a.feed(r.events, s, r.state);
    expect(a.busy()).toBe(false);
    expect(a.pose(r.state.units[u.id]!).pos).toEqual(r.state.units[u.id]!.pos);
  });
});
