import type { ArmorType, AttackType, BuildingDef, UnitDef } from './types.ts';

/** Damage multiplier by attack type vs armor. 0 = can't hit at all (e.g. melee vs air). */
export const DAMAGE_TABLE: Record<AttackType, Record<ArmorType, number>> = {
  melee: { light: 1.0, heavy: 0.8, air: 0, structure: 0.6 },
  ranged: { light: 1.0, heavy: 0.6, air: 1.2, structure: 0.3 },
  siege: { light: 0.8, heavy: 1.2, air: 0, structure: 2.0 },
  magic: { light: 1.0, heavy: 1.0, air: 1.0, structure: 1.0 },
  antiair: { light: 0.5, heavy: 0.5, air: 2.0, structure: 0.2 },
};

export const RETALIATION_FACTOR = 0.5;
/** A Sovereign can rebuild its faction's Hall once it has been destroyed: this cost and time. */
export const HALL_REBUILD = { cost: 10, turns: 2 };
export const FORTIFY_FACTOR = 1 / 1.5;
export const SPLASH_RADIUS = 70;
export const SPLASH_FACTOR = 0.5;

/** Fill in unit defaults (ground, no keywords, generic faction). Used by faction data too. */
export const def = (
  d: Omit<UnitDef, 'air' | 'sovereign' | 'keywords' | 'builder' | 'faction'> & Partial<UnitDef>,
): UnitDef => ({
  faction: 'generic',
  air: false,
  sovereign: false,
  builder: false,
  keywords: [],
  ...d,
});

/** M2's generic roster, used by both sides until factions arrive (M5). */
export const GENERIC_ROSTER: Record<string, UnitDef> = {
  sovereign: def({
    id: 'sovereign',
    cost: 0,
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
    cost: 5,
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
    cost: 6,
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
    cost: 8,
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
    cost: 10,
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
  builder: def({
    id: 'builder',
    name: 'Builder',
    glyph: 'B',
    cost: 4,
    radius: 11,
    hp: 8,
    move: 170,
    range: 6,
    attack: 2,
    attackType: 'melee',
    armor: 'light',
    builder: true,
    blurb: 'Raises buildings: select it, pick a building, tap the ground nearby.',
  }),
  catapult: def({
    id: 'catapult',
    cost: 10,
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

/** Fill in building defaults. Generic buildings use their id as their role. */
export const bdef = (
  d: Omit<BuildingDef, 'trains' | 'foodBonus' | 'onRift' | 'upgradeOf' | 'anchor' | 'faction' | 'role'> &
    Partial<BuildingDef>,
): BuildingDef => ({
  faction: 'generic',
  role: d.id as BuildingDef['role'],
  trains: [],
  foodBonus: 0,
  onRift: false,
  upgradeOf: null,
  anchor: false,
  ...d,
});

/** M3's generic buildings, shared by both sides until factions arrive. */
export const GENERIC_BUILDINGS: Record<string, BuildingDef> = {
  hall: bdef({
    id: 'hall',
    name: 'Hall',
    glyph: 'H',
    radius: 34,
    hp: 40,
    cost: 0,
    buildTurns: 0,
    trains: ['builder', 'footman', 'archer'],
    blurb: 'Your seat of power. Trains builders and basic troops.',
  }),
  barracks: bdef({
    id: 'barracks',
    name: 'Barracks',
    glyph: 'K',
    radius: 26,
    hp: 25,
    cost: 8,
    buildTurns: 2,
    trains: ['footman', 'archer', 'rider', 'catapult'],
    blurb: 'Trains the full line: footmen, archers, riders, catapults.',
  }),
  aerie: bdef({
    id: 'aerie',
    name: 'Aerie',
    glyph: 'Æ',
    radius: 24,
    hp: 20,
    cost: 12,
    buildTurns: 3,
    trains: ['gryphon'],
    blurb: 'Trains gryphons.',
  }),
  granary: bdef({
    id: 'granary',
    name: 'Granary',
    glyph: 'G',
    radius: 20,
    hp: 15,
    cost: 6,
    buildTurns: 2,
    foodBonus: 0.5,
    foodCap: 1,
    blurb: '+1 Food per turn and +2 Food cap in Hell: more units through the gate.',
  }),
  riftStone: bdef({
    id: 'riftStone',
    name: 'Rift Stone',
    glyph: '◎',
    radius: 18,
    hp: 15,
    cost: 6,
    buildTurns: 2,
    onRift: true,
    blurb: 'Claims a rift site. Upgrade it to a Rift Anchor for a second Hellgate.',
  }),
  riftAnchor: bdef({
    id: 'riftAnchor',
    name: 'Rift Anchor',
    glyph: '⚓',
    radius: 18,
    hp: 22,
    cost: 12,
    buildTurns: 3,
    onRift: true,
    upgradeOf: 'riftStone',
    anchor: true,
    blurb:
      'Upgrade a Rift Stone: opens a second Hellgate (+5 unit cap, +1 Food a turn, +2 Food cap) while it stands.',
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

/** Starting position in a full match: a Hall and a small force (offsets face east for seat 0). */
export const MATCH_START = {
  mana: 10,
  hall: { dx: -150, dy: 0 },
  army: [
    { defId: 'sovereign', dx: -60, dy: 0 },
    { defId: 'builder', dx: -90, dy: -80 },
    { defId: 'footman', dx: 40, dy: -50 },
    { defId: 'footman', dx: 40, dy: 50 },
    { defId: 'archer', dx: -10, dy: 110 },
  ],
};

/**
 * Overworld demons (game-design §6.4): huge, slow, hostile to everyone. Raised by a gate overrun or
 * dragged up by Cinder's Pact of Embers. Not part of any faction.
 */
export const DEMON_UNIT_ID = 'risen-demon';
export const DEMON_ROSTER: Record<string, UnitDef> = {
  [DEMON_UNIT_ID]: {
    id: DEMON_UNIT_ID,
    faction: 'demon',
    name: 'Risen Demon',
    glyph: 'Ω',
    radius: 28,
    hp: 40,
    move: 150,
    range: 10,
    attack: 10,
    attackType: 'melee',
    armor: 'heavy',
    air: false,
    keywords: ['splash'],
    sovereign: false,
    builder: false,
    cost: 0,
    blurb:
      'A demon loose in the Overworld. Hostile to everyone: after the turn of the player who let it out, it smashes the nearest thing it senses, or lumbers toward the biggest army. It can be killed here.',
  },
};
