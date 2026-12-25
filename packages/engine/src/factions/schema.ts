import { z } from 'zod';
import type { HellTraits } from '../hell/types.ts';
import type { BuildingDef, UnitDef } from '../overworld/types.ts';

/**
 * Faction data, version 1. Built-in factions are plain data run through `loadFaction`, exactly
 * as a mod's JSON will be (roadmap M12). Rules stay in code; numbers and rosters live here.
 */
export const FACTION_SCHEMA_VERSION = 1;

const Id = z.string().regex(/^[a-z][a-zA-Z0-9-]*$/, 'ids are lower-case letters, digits and dashes');
const Keyword = z.enum([
  'dash',
  'escape',
  'fortify',
  'stiff',
  'splash',
  'persist',
  'ambush',
  'burn',
  'heal',
  'convert',
]);

const UnitSchema = z.object({
  id: Id,
  name: z.string().min(1).max(40),
  glyph: z.string().min(1).max(2),
  radius: z.number().min(6).max(40),
  hp: z.number().int().min(1).max(200),
  move: z.number().min(0).max(1000),
  range: z.number().min(0).max(1000),
  attack: z.number().min(0).max(50),
  attackType: z.enum(['melee', 'ranged', 'siege', 'magic', 'antiair']),
  armor: z.enum(['light', 'heavy', 'air', 'structure']),
  air: z.boolean().default(false),
  domain: z.enum(['ground', 'naval', 'amphibious']).default('ground'),
  keywords: z.array(Keyword).default([]),
  sovereign: z.boolean().default(false),
  builder: z.boolean().default(false),
  cost: z.number().int().min(0).max(500),
  blurb: z.string().max(200).default(''),
});

const BuildingSchema = z.object({
  id: Id,
  name: z.string().min(1).max(40),
  glyph: z.string().min(1).max(2),
  role: z.enum(['hall', 'barracks', 'aerie', 'granary', 'riftStone', 'riftAnchor', 'harbor', 'bridge']),
  radius: z.number().min(8).max(60),
  hp: z.number().int().min(1).max(500),
  cost: z.number().int().min(0).max(500),
  buildTurns: z.number().int().min(0).max(10),
  trains: z.array(Id).default([]),
  foodBonus: z.number().int().min(0).max(10).default(0),
  manaIncome: z.number().int().min(0).max(20).default(0),
  onRift: z.boolean().default(false),
  upgradeOf: Id.nullable().default(null),
  anchor: z.boolean().default(false),
  coastal: z.boolean().default(false),
  foodCap: z.number().int().min(0).max(20).default(0),
  bridge: z.boolean().default(false),
  blurb: z.string().max(200).default(''),
});

const Offset = z.object({ dx: z.number(), dy: z.number() });

export const FactionSchema = z.object({
  schema: z.literal(FACTION_SCHEMA_VERSION),
  id: Id,
  name: z.string().min(1).max(40),
  blurb: z.string().max(300).default(''),
  units: z.array(UnitSchema).min(1),
  buildings: z.array(BuildingSchema).min(1),
  start: z.object({
    mana: z.number().int().min(0).max(500),
    hall: Offset.extend({ defId: Id }),
    army: z.array(Offset.extend({ defId: Id })).min(1),
  }),
  hell: z
    .object({
      delverMove: z.number().int().min(1).max(4).nullable().default(null),
      hellsworn: z.boolean().default(false),
      offering: z.boolean().default(false),
      cleansing: z.boolean().default(false),
    })
    .default({ delverMove: null, hellsworn: false, offering: false, cleansing: false }),
});

export type FactionData = z.input<typeof FactionSchema>;

export type FactionDef = {
  id: string;
  name: string;
  blurb: string;
  units: Record<string, UnitDef>;
  buildings: Record<string, BuildingDef>;
  start: {
    mana: number;
    hall: { defId: string; dx: number; dy: number };
    army: { defId: string; dx: number; dy: number }[];
  };
  hell: HellTraits;
};

/** Parse and cross-check faction data. Throws with every problem listed. */
export function loadFaction(data: unknown): FactionDef {
  const f = FactionSchema.parse(data);
  const problems: string[] = [];
  const units = Object.fromEntries(f.units.map((u) => [u.id, { ...u, faction: f.id } as UnitDef]));
  const buildings = Object.fromEntries(
    f.buildings.map((b) => [b.id, { ...b, faction: f.id } as BuildingDef]),
  );
  if (Object.keys(units).length !== f.units.length) problems.push('duplicate unit ids');
  if (Object.keys(buildings).length !== f.buildings.length) problems.push('duplicate building ids');
  if (f.units.filter((u) => u.sovereign).length !== 1) problems.push('needs exactly one sovereign unit');
  if (!f.units.some((u) => u.builder)) problems.push('needs a builder unit');
  for (const b of f.buildings) {
    for (const t of b.trains) if (!units[t]) problems.push(`${b.id} trains unknown unit ${t}`);
    if (b.upgradeOf && !buildings[b.upgradeOf])
      problems.push(`${b.id} upgrades unknown building ${b.upgradeOf}`);
  }
  if (!buildings[f.start.hall.defId]) problems.push(`start hall ${f.start.hall.defId} is not a building`);
  for (const a of f.start.army) if (!units[a.defId]) problems.push(`start army has unknown unit ${a.defId}`);
  if (!f.start.army.some((a) => units[a.defId]?.sovereign)) problems.push('start army needs the sovereign');
  if (problems.length) throw new Error(`faction ${f.id}: ${problems.join('; ')}`);
  return { id: f.id, name: f.name, blurb: f.blurb, units, buildings, start: f.start, hell: f.hell };
}
