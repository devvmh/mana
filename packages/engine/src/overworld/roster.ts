import type { ArmorType, AttackType, UnitDef } from './types.ts';

/** Damage multiplier by attack type vs armor. 0 = can't hit at all (e.g. melee vs air). */
export const DAMAGE_TABLE: Record<AttackType, Record<ArmorType, number>> = {
  melee: { light: 1.0, heavy: 0.8, air: 0, structure: 0.6 },
  ranged: { light: 1.0, heavy: 0.6, air: 1.2, structure: 0.3 },
  siege: { light: 0.8, heavy: 1.2, air: 0, structure: 2.0 },
  magic: { light: 1.0, heavy: 1.0, air: 1.0, structure: 1.0 },
  antiair: { light: 0.5, heavy: 0.5, air: 2.0, structure: 0.2 },
};

export const RETALIATION_FACTOR = 0.5;
export const FORTIFY_FACTOR = 1 / 1.5;
export const SPLASH_RADIUS = 70;
export const SPLASH_FACTOR = 0.5;

const def = (d: Omit<UnitDef, 'air' | 'sovereign' | 'keywords'> & Partial<UnitDef>): UnitDef => ({
  air: false,
  sovereign: false,
  keywords: [],
  ...d,
});

/** M2's generic roster, used by both sides until factions arrive (M5). */
export const GENERIC_ROSTER: Record<string, UnitDef> = {
  sovereign: def({
    id: 'sovereign',
    name: 'Sovereign',
    glyph: 'S',
    radius: 18,
    hp: 30,
    move: 170,
    range: 8,
    attack: 6,
    attackType: 'melee',
    armor: 'heavy',
    sovereign: true,
    keywords: ['fortify'],
    blurb: 'Your monarch. If it falls, you lose.',
  }),
  footman: def({
    id: 'footman',
    name: 'Footman',
    glyph: 'F',
    radius: 12,
    hp: 14,
    move: 180,
    range: 6,
    attack: 5,
    attackType: 'melee',
    armor: 'heavy',
    keywords: ['fortify'],
    blurb: 'Sturdy line infantry. Holds ground well.',
  }),
  archer: def({
    id: 'archer',
    name: 'Archer',
    glyph: 'A',
    radius: 11,
    hp: 9,
    move: 170,
    range: 260,
    attack: 4,
    attackType: 'ranged',
    armor: 'light',
    blurb: 'Ranged support. Good against fliers, fragile up close.',
  }),
  rider: def({
    id: 'rider',
    name: 'Rider',
    glyph: 'R',
    radius: 13,
    hp: 12,
    move: 300,
    range: 6,
    attack: 5,
    attackType: 'melee',
    armor: 'light',
    keywords: ['dash'],
    blurb: 'Fast cavalry for flanking and finishing off the wounded.',
  }),
  gryphon: def({
    id: 'gryphon',
    name: 'Gryphon',
    glyph: 'G',
    radius: 14,
    hp: 12,
    move: 340,
    range: 6,
    attack: 5,
    attackType: 'magic',
    armor: 'air',
    air: true,
    keywords: ['escape'],
    blurb: 'Flier. Ignores terrain and cannot be hit by melee.',
  }),
  catapult: def({
    id: 'catapult',
    name: 'Catapult',
    glyph: 'C',
    radius: 15,
    hp: 10,
    move: 120,
    range: 400,
    attack: 6,
    attackType: 'siege',
    armor: 'heavy',
    keywords: ['splash', 'stiff'],
    blurb: 'Long-range siege. Splashes nearby units; never strikes back.',
  }),
};

/** Each side's starting army in a skirmish, placed around its start point (offsets face east for seat 0). */
export const SKIRMISH_ARMY: { defId: string; dx: number; dy: number }[] = [
  { defId: 'sovereign', dx: -60, dy: 0 },
  { defId: 'footman', dx: 40, dy: -70 },
  { defId: 'footman', dx: 50, dy: 0 },
  { defId: 'footman', dx: 40, dy: 70 },
  { defId: 'archer', dx: -10, dy: -110 },
  { defId: 'archer', dx: -10, dy: 110 },
  { defId: 'rider', dx: 0, dy: -170 },
  { defId: 'gryphon', dx: -110, dy: -90 },
  { defId: 'catapult', dx: -120, dy: 60 },
];
