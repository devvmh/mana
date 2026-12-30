import { describe, expect, it } from 'vitest';
import {
  applyOwCommand,
  canEmbark,
  canLand,
  damage,
  dist,
  EMBARK_COST,
  EMBARK_MOVE,
  embarkSpots,
  exactClearance,
  fromSheet,
  landSpots,
  newMatch,
  OW_MAPS,
  planMove,
  previewAttack,
  targetOf,
  type OwCommand,
  type OwState,
  type OwUnit,
  UNIT_DEFS,
  unitDef,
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

/** An empty River Crossing for `f1`, with a dry spot on the river's west bank and deep water beside it. */
function river(f1: string) {
  const m = newMatch({ seed: 'embark', factions: { p1: f1, p2: 'cinder' } });
  const s = m.ow;
  s.units = {};
  s.buildings = {};
  s.activePlayer = 'p1';
  s.mana.p1 = 10;
  const { y } = fromSheet(0, 610);
  let x = fromSheet(900, 0).x;
  while (exactClearance(s.map, { x, y }, 'naval') < 20 && x < s.map.width) x += 2;
  let bx = x - 30;
  while (exactClearance(s.map, { x: bx, y }, 'ground') < 12 && bx > 0) bx -= 2;
  return { s, bank: { x: bx, y }, water: { x: x + 4, y } };
}

/** A Cinder match on Twin Isles with a finished pier jutting west off p1's island, and the spot at its foot. */
function pier() {
  const m = newMatch({
    seed: 'pier',
    factions: { p1: 'cinder', p2: 'concord' },
    map: OW_MAPS['twin-isles']!,
  });
  const s = m.ow;
  s.activePlayer = 'p1';
  s.mana.p1 = 50;
  const builder = Object.values(s.units).find((u) => u.owner === 'p1' && UNIT_DEFS[u.defId]!.builder)!;
  let x = builder.pos.x;
  const y = builder.pos.y;
  while (exactClearance(s.map, { x, y }, 'ground') >= 0 && x > 0) x -= 2;
  builder.pos = { x: x + 20, y };
  const st = ok(s, { type: 'build', unitId: builder.id, defId: 'cin-bridge', pos: { x: x - 60, y } });
  const b = Object.values(st.buildings).find((o) => o.defId === 'cin-bridge')!;
  b.remaining = 0;
  st.map.bridges = [...(st.map.bridges ?? []), { id: b.id, a: b.span!.a, b: b.span!.b, halfWidth: 24 }];
  // Out on the deck, halfway along.
  const deck = { x: (b.span!.a.x + b.span!.b.x) / 2, y: (b.span!.a.y + b.span!.b.y) / 2 };
  return { s: st, deck, bridge: b, shore: { x: x + 20, y } };
}

describe('embarking', () => {
  it('afloat, a land unit sails at a fixed speed behind a heavy hull, keeps its weapon, and leaves fortify ashore', () => {
    const d = unitDef({ defId: 'sky-spearman', embarked: true });
    const ashore = UNIT_DEFS['sky-spearman']!;
    expect(d.domain).toBe('naval');
    expect(d.move).toBe(EMBARK_MOVE);
    expect(d.armor).toBe('heavy');
    expect(d.keywords).not.toContain('fortify');
    expect([d.attack, d.range, d.attackType, d.hp]).toEqual([
      ashore.attack,
      ashore.range,
      ashore.attackType,
      ashore.hp,
    ]);
    expect(unitDef({ defId: 'thorn-treewalker', embarked: true }).keywords).not.toContain('camouflage');
    expect(unitDef({ defId: 'thorn-elder', embarked: true }).trains).toEqual([]);
  });

  it('Cinder embarks only from on its own finished bridge (the boat sets off beside it), for 1 mana, and it ends the move', () => {
    const { s, deck, bridge, shore } = pier();
    const away = put(s, 'cin-brute', 'p1', shore.x + 200, shore.y);
    expect(canEmbark(s, away.id)).toBe('stand on one of your bridges to embark');
    const u = put(s, 'cin-brute', 'p1', deck.x, deck.y);
    expect(canEmbark(s, u.id)).toBeNull();
    const spots = embarkSpots(s, u.id);
    expect(spots.length).toBeGreaterThan(0);
    const mana = s.mana.p1!;
    const st = ok(s, { type: 'embark', unitId: u.id, to: spots[0]! });
    const v = st.units[u.id]!;
    expect(v.embarked).toBe(true);
    expect(v.pos).toEqual(spots[0]);
    expect(v.movesLeft).toBe(0);
    expect(st.mana.p1).toBe(mana - EMBARK_COST);
    expect(unitDef(v).domain).toBe('naval');
    // Not from someone else's bridge.
    const s2: OwState = JSON.parse(JSON.stringify(s));
    s2.buildings[bridge.id]!.owner = 'p2';
    expect(canEmbark(s2, u.id)).toBe('stand on one of your bridges to embark');
    // Not without the mana.
    const s3: OwState = JSON.parse(JSON.stringify(s));
    s3.mana.p1 = EMBARK_COST - 0.5;
    expect(canEmbark(s3, u.id)).toMatch(/costs/);
  });

  it('Thralls embark free, but it still ends the move', () => {
    const { s, deck } = pier();
    const t = put(s, 'cin-thrall', 'p1', deck.x, deck.y);
    s.mana.p1 = 0;
    expect(canEmbark(s, t.id)).toBeNull();
    const spot = embarkSpots(s, t.id)[0]!;
    const st = ok(s, { type: 'embark', unitId: t.id, to: spot });
    expect(st.units[t.id]!.embarked).toBe(true);
    expect(st.units[t.id]!.movesLeft).toBe(0);
    expect(st.mana.p1).toBe(0);
    // A Brute on the same deck can't, with no mana.
    const b = put(st, 'cin-brute', 'p1', deck.x, deck.y);
    expect(canEmbark(st, b.id)).toMatch(/costs 1 mana/);
  });

  it('Thornwild embarks from any shore; fliers and swimmers never embark', () => {
    const { s, bank } = river('thornwild');
    const wolf = put(s, 'thorn-wolfkin', 'p1', bank.x, bank.y);
    expect(canEmbark(s, wolf.id)).toBeNull();
    expect(embarkSpots(s, wolf.id).length).toBeGreaterThan(0);
    const crow = put(s, 'thorn-stormcrow', 'p1', bank.x, bank.y - 60);
    expect(canEmbark(s, crow.id)).toMatch(/can't embark/);
    const sky = river('concord');
    const spear = put(sky.s, 'sky-spearman', 'p1', sky.bank.x, sky.bank.y);
    expect(canEmbark(sky.s, spear.id)).toBe('stand on one of your bridges to embark');
    const tide = river('tidecourt');
    const guard = put(tide.s, 'tide-reefguard', 'p1', tide.bank.x, tide.bank.y);
    expect(canEmbark(tide.s, guard.id)).toMatch(/can't embark/);
  });

  it('afloat it sails, fights from the water, and lands on any shore (not in the water or too far off)', () => {
    const { s, bank } = river('thornwild');
    const spit = put(s, 'thorn-spitter', 'p1', bank.x, bank.y);
    const st = ok(s, { type: 'embark', unitId: spit.id, to: embarkSpots(s, spit.id)[0]! });
    const boat = st.units[spit.id]!;
    // Next turn: a full boat's move, on water only.
    boat.movesLeft = unitDef(boat).move;
    expect(planMove(st, boat, bank)).toBeNull();
    const downstream = { x: boat.pos.x, y: boat.pos.y + 60 };
    if (exactClearance(st.map, downstream, 'naval') >= unitDef(boat).radius)
      expect(planMove(st, boat, downstream)).not.toBeNull();
    // It shoots from the water with its own weapon.
    const foe = put(st, 'cin-brute', 'p2', boat.pos.x - 150, boat.pos.y);
    expect(exactClearance(st.map, foe.pos, 'ground')).toBeGreaterThan(0);
    expect(previewAttack(st, boat, foe.id)?.damage).toBe(
      damage({ ...boat, embarked: false }, targetOf(st, foe.id)!),
    );
    // Landing: into the water, or far off, won't do.
    expect(canLand(st, boat.id, { x: boat.pos.x + 30, y: boat.pos.y })).toMatch(/no room|too far/);
    expect(canLand(st, boat.id, foe.pos)).toBe('too far from the shore');
    const spots = landSpots(st, boat.id);
    expect(spots.length).toBeGreaterThan(0);
    const st2 = ok(st, { type: 'land', unitId: boat.id, to: spots[0]! });
    const v = st2.units[boat.id]!;
    expect(v.embarked).toBeUndefined();
    expect(v.movesLeft).toBe(0);
    expect(dist(v.pos, spots[0]!)).toBe(0);
    expect(unitDef(v).domain ?? 'ground').toBe('ground');
  });

  it('the Thresher hits anything on the water half again as hard', () => {
    const { s, bank, water } = river('thornwild');
    const shark = put(s, 'thorn-thresher', 'p1', water.x, water.y);
    const wolf = put(s, 'cin-brute', 'p2', bank.x, bank.y);
    const ashore = damage(shark, targetOf(s, wolf.id)!);
    s.units[wolf.id]!.embarked = true;
    const afloat = damage(shark, targetOf(s, wolf.id)!);
    // Heavy either way (a Brute ashore, a hull afloat): melee 0.8 ashore, 1.5 on the water.
    expect(ashore).toBe(Math.round(7 * 0.8));
    expect(afloat).toBe(Math.round(7 * 1.5));
  });
});
