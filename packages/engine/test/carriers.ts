/**
 * Carriers for the carry-keyword tests. No faction fields one any more (embarking replaced the
 * Galley, the Raft and the Thresher's saddle), but mods still can: these are the old three.
 */
import { UNIT_DEFS, type UnitDef } from '../src/index.ts';

const like = (id: string, base: string, d: Partial<UnitDef>): void => {
  UNIT_DEFS[id] = { ...UNIT_DEFS[base]!, ...d, id };
};
like('test-raft', 'cin-brute', {
  name: 'Raft',
  radius: 18,
  hp: 20,
  move: 220,
  range: 10,
  attack: 3,
  attackType: 'melee',
  armor: 'heavy',
  domain: 'naval',
  keywords: ['carry'],
  capacity: 5,
});
like('test-galley', 'sky-spearman', {
  name: 'Galley',
  radius: 18,
  hp: 22,
  move: 200,
  range: 0,
  attack: 0,
  attackType: 'ranged',
  armor: 'heavy',
  domain: 'naval',
  keywords: ['carry', 'deck'],
  capacity: 3,
});
like('test-thresher', 'thorn-thresher', {
  name: 'Saddled Thresher',
  keywords: ['carry'],
  vsNaval: undefined,
});
