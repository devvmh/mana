import { MATCH_BOTS } from '@mana/ai';
import {
  applyMatchCommand,
  fromSheet,
  newMatch,
  OW_MAPS,
  seedRng,
  type MatchCommand,
  type MatchState,
  type OwUnit,
  exactClearance,
  UNIT_DEFS,
} from '@mana/engine';
import { describe, expect, it } from 'vitest';

/** Run p1's bot for a few turns while p2 just passes; returns p1's Overworld commands. */
function play(s: MatchState, turns: number): { cmds: string[]; s: MatchState } {
  const bot = MATCH_BOTS.normal!();
  const rng = seedRng('x');
  const cmds: string[] = [];
  for (let i = 0; i < 200 && s.status === 'playing' && s.ow.turn <= turns; i++) {
    const p1 = s.ow.activePlayer === 'p1';
    const cmd: MatchCommand = p1
      ? bot.nextCommand(s, rng)
      : { type: s.phase === 'hell' ? 'endTurn' : 'enterHell' };
    if (cmd.type === 'ow' && p1) cmds.push(cmd.cmd.type);
    const r = applyMatchCommand(s, cmd);
    if (r.ok) s = r.state;
    else {
      const e = applyMatchCommand(s, { type: s.phase === 'hell' ? 'endTurn' : 'enterHell' });
      if (!e.ok) break;
      s = e.state;
    }
  }
  return { cmds, s };
}

const only = (s: MatchState, keep: OwUnit[]) => {
  s.ow.units = Object.fromEntries(keep.map((u) => [u.id, u]));
  s.ow.buildings = {};
};

describe('computer opponent', () => {
  it('embarks a unit when the walk round the water is long, and lands one afloat near its goal', () => {
    const s = newMatch({
      seed: 'f',
      factions: { p1: 'thornwild', p2: 'concord' },
      map: OW_MAPS['river-delta']!,
    });
    const find = (owner: string, defId: string) =>
      Object.values(s.ow.units).find((u) => u.owner === owner && u.defId === defId)!;
    const sov = find('p1', 'thorn-sovereign');
    const wolf = find('p1', 'thorn-spitter');
    const foeSov = find('p2', 'sky-sovereign');
    const spear = find('p2', 'sky-spearman');
    sov.pos = fromSheet(700, 900);
    wolf.pos = fromSheet(760, 940);
    spear.pos = fromSheet(1000, 1300);
    only(s, [sov, wolf, foeSov, spear]);
    s.ow.mana.p1 = 2;
    // The Spearman is across the water: the Spitter takes to it rather than walk round.
    const before = structuredClone(s);
    expect(play(s, 2).cmds).toContain('embark');
    // Afloat with nothing to shoot, it comes ashore to muster by its Sovereign.
    const boat = Object.values(play(before, 1).s.ow.units).find((u) => u.id === wolf.id && u.embarked)!;
    const s2 = newMatch({
      seed: 'f',
      factions: { p1: 'thornwild', p2: 'concord' },
      map: OW_MAPS['river-delta']!,
    });
    only(s2, [{ ...sov }, { ...boat, movesLeft: 200, hasAttacked: false }, find('p2', 'sky-sovereign')]);
    expect(play(s2, 1).cmds).toContain('land');
  });

  it('sets the ground alight with Pyromancers when enemies close in out of reach', () => {
    const s = newMatch({ seed: 'p', factions: { p1: 'cinder', p2: 'concord' } });
    const find = (owner: string, defId: string) =>
      Object.values(s.ow.units).find((u) => u.owner === owner && u.defId === defId)!;
    const sov = find('p1', 'cin-sovereign');
    const pyro = { ...find('p1', 'cin-builder'), id: 'py', defId: 'cin-pyromancer', hp: 8 };
    const foeSov = find('p2', 'sky-sovereign');
    const spear = find('p2', 'sky-spearman');
    pyro.pos = { x: sov.pos.x + 40, y: sov.pos.y };
    spear.pos = { x: pyro.pos.x + 260 + 11 + 12 + 120, y: pyro.pos.y };
    only(s, [sov, pyro, foeSov, spear]);
    s.ow.mana.p1 = 0;
    const { cmds } = play(s, 1);
    expect(cmds).toContain('scorch');
  });

  it("doesn't send melee after an enemy out on the water it can't hit", () => {
    const s = newMatch({
      seed: 'g',
      factions: { p1: 'cinder', p2: 'tidecourt' },
      map: OW_MAPS['lake-heart']!,
    });
    const find = (owner: string, defId: string) =>
      Object.values(s.ow.units).find((u) => u.owner === owner && u.defId === defId)!;
    const sov = find('p1', 'cin-sovereign');
    const thrall = find('p1', 'cin-thrall');
    const foeSov = find('p2', 'tide-sovereign');
    // A Leviathan out on the lake, up and ahead of our Sovereign, too far from shore to hit back.
    const at = { x: 420, y: 560 };
    expect(exactClearance(s.ow.map, at, 'naval')).toBeGreaterThan(60);
    sov.pos = { x: 130, y: 860 };
    thrall.pos = { x: 170, y: 860 };
    const lev = {
      ...foeSov,
      id: 'lev',
      defId: 'tide-leviathan',
      hp: UNIT_DEFS['tide-leviathan']!.hp,
      pos: at,
    };
    only(s, [sov, thrall, foeSov, lev]);
    s.ow.mana.p1 = 0;
    const end = play(s, 1).s.ow.units[thrall.id]!.pos;
    // It musters in front of its Sovereign rather than heading for the shore to be shelled.
    expect(Math.abs(end.y - sov.pos.y)).toBeLessThan(60);
  });
});
