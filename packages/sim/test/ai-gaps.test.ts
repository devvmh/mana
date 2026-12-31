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
    // It keeps back rather than heading for the shore to be shelled.
    const from = (p: { x: number; y: number }) => Math.hypot(p.x - at.x, p.y - at.y);
    expect(from(end)).toBeGreaterThanOrEqual(from(thrall.pos));
  });

  it("sails round its island for an enemy Sovereign in a pond it can't sail into", () => {
    const s = newMatch({
      seed: 'g',
      factions: { p1: 'thornwild', p2: 'tidecourt' },
      map: OW_MAPS['twin-isles']!,
    });
    const find = (owner: string, defId: string) =>
      Object.values(s.ow.units).find((u) => u.owner === owner && u.defId === defId)!;
    const sov = find('p1', 'thorn-sovereign');
    const foeSov = find('p2', 'tide-sovereign');
    // Two Threshers (water only) in the sea behind our island, late enough in the game to march.
    const lev = (id: string, pos: { x: number; y: number }) => ({
      ...sov,
      id,
      defId: 'thorn-thresher',
      hp: UNIT_DEFS['thorn-thresher']!.hp,
      pos,
    });
    const a = lev('lev-a', { x: 85, y: 457 });
    const b = lev('lev-b', { x: 85, y: 543 });
    only(s, [sov, foeSov, a, b]);
    s.ow.turn = 30;
    s.ow.mana.p1 = 0;
    const after = play(s, 30).s.ow.units;
    // The Sovereign stands in a home pond cut off from the sea, so there's no path to it: aim for
    // the nearest water a ship can get to instead of sitting still.
    for (const l of [a, b]) {
      const end = after[l.id]!.pos;
      expect(Math.hypot(end.x - l.pos.x, end.y - l.pos.y)).toBeGreaterThan(100);
    }
  });

  it("doesn't buy ships when the enemy is inland, out of their reach", () => {
    const s = newMatch({
      seed: 'g',
      factions: { p1: 'tidecourt', p2: 'cinder' },
      map: OW_MAPS['lake-heart']!,
    });
    const hall = Object.values(s.ow.buildings).find((b) => b.owner === 'p1')!;
    s.ow.buildings['harbor'] = { ...hall, id: 'harbor', defId: 'tide-harbor', pos: { x: 420, y: 560 } };
    s.ow.buildings['temple'] = { ...hall, id: 'temple', defId: 'tide-temple', pos: { x: 200, y: 760 } };
    // The Cinder Sovereign inland on the far shore, guarded by Thralls: nothing a ship can shell.
    const foeSov = Object.values(s.ow.units).find((u) => u.owner === 'p2' && u.defId === 'cin-sovereign')!;
    foeSov.pos = { x: 1560, y: 200 };
    s.ow.mana.p1 = 10;
    const before = Object.keys(s.ow.units).length;
    const after = Object.values(play(s, 1).s.ow.units);
    expect(after.length).toBeGreaterThan(before);
    expect(after.filter((u) => u.owner === 'p1' && u.defId === 'tide-leviathan')).toHaveLength(0);
  });

  it('steps out of reach of a ship it cannot hit back, rather than wait to be shelled', () => {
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
    const at = { x: 420, y: 560 };
    sov.pos = { x: 130, y: 760 };
    // Already standing at the muster point in front of the Sovereign, within a Leviathan's reach.
    thrall.pos = { x: 330, y: 760 };
    const lev = {
      ...foeSov,
      id: 'lev',
      defId: 'tide-leviathan',
      hp: UNIT_DEFS['tide-leviathan']!.hp,
      pos: at,
    };
    only(s, [sov, thrall, foeSov, lev]);
    s.ow.mana.p1 = 0;
    const d = UNIT_DEFS['tide-leviathan']!;
    const reach = d.move + d.range + d.radius + UNIT_DEFS['cin-thrall']!.radius;
    expect(Math.hypot(thrall.pos.x - at.x, thrall.pos.y - at.y)).toBeLessThan(reach);
    const end = play(s, 1).s.ow.units[thrall.id]!.pos;
    // Out of reach is more than one move away here: it backs off as far as it can.
    expect(Math.hypot(end.x - at.x, end.y - at.y)).toBeGreaterThan(
      Math.hypot(thrall.pos.x - at.x, thrall.pos.y - at.y) + 100,
    );
  });
});
