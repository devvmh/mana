import { MATCH_BOTS } from '@mana/ai';
import {
  applyMatchCommand,
  cellCoord,
  newMatch,
  OW_MAPS,
  PLAYABLE_FACTIONS,
  seedRng,
  type MatchCommand,
  type Vec,
} from '@mana/engine';
import { describe, expect, it } from 'vitest';

describe('mirrored maps play as mirrors', () => {
  it('a point on a cell edge and its mirror land in mirrored cells', () => {
    const W = 2400;
    const cols = W / 20;
    // (The centre line itself, x = W / 2, is its own mirror, so it can't be in two cells at once.)
    for (const x of [0, 20, 260, 340, 1180, 1220, 2380]) {
      expect(cellCoord(W - x, W, cols), `x=${x}`).toBe(cols - 1 - cellCoord(x, W, cols));
    }
  });

  // A bot in either seat, facing an opponent that just passes, sees a mirrored world, so its
  // Overworld commands must be exact mirrors. (The opponent passes so that one seat's moves can't
  // colour the other's: forward starts, like Thornwild's forest, let first moves meet.) Before the
  // fix, start positions on cell edges and scan-order tie-breaks made the west seat win ~65% of
  // River Delta games.
  for (const map of Object.values(OW_MAPS)) {
    for (const faction of PLAYABLE_FACTIONS) {
      it(`${map.id}, ${faction}: both seats open with mirrored moves`, () => {
        const log: Record<string, string[]> = { p1: [], p2: [] };
        for (const actor of ['p1', 'p2']) {
          const s = newMatch({ seed: 'mirror', factions: { p1: faction, p2: faction }, map });
          const bot = MATCH_BOTS.normal!();
          const rng = seedRng('same');
          const names: Record<string, Record<string, string>> = { p1: {}, p2: {} };
          const label = (p: string, id: string) =>
            (names[p]![id] ??=
              `${s.ow.units[id]?.defId ?? s.ow.buildings[id]?.defId}#${Object.keys(names[p]!).length}`);
          const at = (v: Vec, p: string) =>
            p === 'p1'
              ? `${Math.round(v.x)},${Math.round(v.y)}`
              : `${Math.round(map.width - v.x)},${Math.round(map.height - v.y)}`;
          while (s.ow.turn <= 2) {
            const p = s.ow.activePlayer;
            const cmd: MatchCommand =
              p === actor ? bot.nextCommand(s, rng) : { type: s.phase === 'hell' ? 'endTurn' : 'enterHell' };
            if (cmd.type === 'ow') {
              const c = cmd.cmd as {
                type: string;
                unitId?: string;
                buildingId?: string;
                defId?: string;
                to?: Vec;
                pos?: Vec;
              };
              const who = c.unitId ?? c.buildingId;
              log[p]!.push(
                [
                  c.type,
                  who ? label(p, who) : '',
                  c.defId ?? '',
                  c.to ? at(c.to, p) : '',
                  c.pos ? at(c.pos, p) : '',
                ].join(' '),
              );
            }
            const r = applyMatchCommand(s, cmd, { inPlace: true });
            if (!r.ok) applyMatchCommand(s, { type: 'endTurn' }, { inPlace: true });
          }
        }
        expect(log.p1!.length).toBeGreaterThan(0);
        expect(log.p2).toEqual(log.p1);
      });
    }
  }
});
