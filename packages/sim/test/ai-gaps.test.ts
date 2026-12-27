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
  it('ferries a unit across the water with a Thresher when the walk round is long', () => {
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
    const thresher = { ...wolf, id: 'thr', defId: 'thorn-thresher', hp: 10, pos: fromSheet(790, 1010) };
    only(s, [sov, wolf, foeSov, spear, thresher]);
    s.ow.mana.p1 = 0;
    const { cmds } = play(s, 3);
    expect(cmds).toContain('board');
    expect(cmds).toContain('unload');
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
});
