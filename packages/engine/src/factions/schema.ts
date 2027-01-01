import { z } from 'zod';
import type { HellTraits } from '../hell/types.ts';
import type { BuildingDef, Stride, UnitDef } from '../overworld/types.ts';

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
  'swarm',
  'splash',
  'persist',
  'ambush',
  'camouflage',
  'burn',
  'flammable',
  'heal',
  'convert',
  'forage',
  'rite',
]);

const UnitSchema = z.object({
  id: Id,
  name: z.string().min(1).max(40),
  glyph: z.string().min(1).max(2),
  radius: z.number().min(6).max(40).describe('Body radius in world units (a footman is 12).'),
  hp: z.number().int().min(1).max(200),
  move: z.number().min(0).max(1000).describe('Movement per turn in world units (forest costs double).'),
  range: z.number().min(0).max(1000).describe('Attack reach, edge to edge. Melee is about 6–8.'),
  attack: z.number().min(0).max(50),
  attackType: z
    .enum(['melee', 'ranged', 'siege', 'magic', 'antiair'])
    .describe('Damage type; see DAMAGE_TABLE for multipliers against each armor.'),
  armor: z.enum(['light', 'heavy', 'air', 'structure']),
  air: z
    .boolean()
    .default(false)
    .describe('Flies: ignores terrain; only ranged, magic and anti-air can hit it.'),
  domain: z
    .enum(['ground', 'naval', 'amphibious'])
    .default('ground')
    .describe('Surface movement: land only, water only, or both.'),
  keywords: z.array(Keyword).default([]).describe('Abilities from the shared vocabulary (docs/modding.md).'),
  bulky: z.boolean().default(false).describe('Too big to enter forests.'),
  vsBuildings: z
    .number()
    .min(0)
    .max(10)
    .default(1)
    .describe(
      'Siege power: damage against buildings and bridges is multiplied by this, on top of the attack type.',
    ),
  vsAir: z
    .number()
    .min(0)
    .max(3)
    .optional()
    .describe("Flak: hits fliers at this multiplier, whatever the attack type (default: the attack type's)."),
  vsNaval: z
    .number()
    .min(0)
    .max(3)
    .optional()
    .describe(
      "Hits anything on the water (ships, sea beasts, embarked units) at this multiplier, whatever the attack type (default: the attack type's).",
    ),
  crust: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe(
      "Water it crosses hardens into a lava crust anyone can walk, lasting this many of its owner's turns (or until broken). Needs a building with role 'crust'.",
    ),
  landSpeed: z
    .number()
    .min(0.05)
    .max(1)
    .optional()
    .describe(
      'Speed multiplier out of the water, on top of the ground it crosses: the Leviathan crawls ashore at 1/4.',
    ),
  embarkCost: z
    .number()
    .min(0)
    .max(10)
    .optional()
    .describe('Mana for this unit to embark (default 1; Thralls embark free). It still ends its move.'),
  sovereign: z.boolean().default(false).describe('Exactly one per faction. If it dies, you lose.'),
  builder: z.boolean().default(false).describe('Can raise buildings.'),
  trains: z
    .array(Id)
    .default([])
    .describe('Mobile trainer: unit ids it can call up beside itself (its action), at their plain cost.'),
  cost: z
    .number()
    .multipleOf(0.5)
    .min(0)
    .max(500)
    .describe('Mana to train (each, when trained in batches), in steps of 0.5.'),
  batch: z
    .number()
    .int()
    .min(2)
    .max(5)
    .optional()
    .describe('Trained this many at a time, for cost × batch (Thralls come in pairs).'),
  foodBonus: z
    .number()
    .multipleOf(0.5)
    .min(0)
    .max(10)
    .default(0)
    .describe('Extra Hell Food per turn while this unit lives (a Fishing Boat), in steps of 0.5.'),
  foodCap: z
    .number()
    .multipleOf(0.5)
    .min(0)
    .max(20)
    .default(0)
    .describe('Raises the Hell Food cap while this unit lives.'),
  blurb: z.string().max(200).default(''),
});

const BuildingSchema = z.object({
  id: Id,
  name: z.string().min(1).max(40),
  glyph: z.string().min(1).max(2),
  role: z
    .enum(['hall', 'barracks', 'aerie', 'granary', 'riftStone', 'riftAnchor', 'harbor', 'bridge', 'crust'])
    .describe('What the building is for. Bots plan by role, so give each role at most one building.'),
  radius: z.number().min(8).max(60),
  hp: z.number().int().min(1).max(500),
  cost: z.number().int().min(0).max(500),
  buildTurns: z.number().int().min(0).max(10).describe('Owner turns to finish. 0 = start-only (the Hall).'),
  trains: z.array(Id).default([]).describe('Unit ids this building trains (one per turn).'),
  foodBonus: z.number().multipleOf(0.5).min(0).max(10).default(0).describe('Extra Hell Food per turn.'),
  onRift: z.boolean().default(false).describe('Must be placed on a rift site.'),
  upgradeOf: Id.nullable().default(null).describe('Built by upgrading this building in place.'),
  anchor: z.boolean().default(false).describe('Opens a second Hellgate while it stands.'),
  coastal: z.boolean().default(false).describe('Must be built on the shore (launches ships).'),
  onWater: z
    .boolean()
    .default(false)
    .describe('Must be built on open water (the whole footprint afloat). Needs an amphibious builder.'),
  foodCap: z.number().multipleOf(0.5).min(0).max(20).default(0).describe('Raises the Hell Food cap.'),
  bridge: z.boolean().default(false).describe('Placed on water; spans to the nearest banks.'),
  nearWater: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .optional()
    .describe('Must be built with water within this distance of its edge.'),
  nearForest: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .optional()
    .describe('Must be built with a forest within this distance of its edge.'),
  blurb: z.string().max(200).default(''),
});

const Offset = z.object({ dx: z.number(), dy: z.number() });

export const FactionSchema = z.object({
  /** Editor hint only: points at faction.schema.json for autocompletion. */
  $schema: z.string().optional(),
  schema: z.literal(FACTION_SCHEMA_VERSION),
  id: Id,
  name: z.string().min(1).max(40),
  blurb: z.string().max(300).default(''),
  units: z.array(UnitSchema).min(1),
  buildings: z.array(BuildingSchema).default([]),
  claimsRifts: z
    .boolean()
    .default(false)
    .describe(
      'Units claim rift sites by standing on them at turn start (for factions without Rift Stones; enables the Rite).',
    ),
  stride: z
    .array(z.enum(['forest', 'beach', 'water']))
    .default([])
    .describe(
      'Terrain this faction’s units cross faster: full speed in forests (others pay double) or on beaches (others pay half again), and double speed in water.',
    ),
  embark: z
    .enum(['bridge', 'anywhere'])
    .default('bridge')
    .describe(
      'Where this faction’s land units can take to the water (embark, for a little mana): from one of its own bridges, or from any shore.',
    ),
  forestGuard: z
    .number()
    .int()
    .min(0)
    .max(5)
    .default(0)
    .describe(
      'Flat damage taken off each hit on this faction’s ground units while they stand in a forest (never below 1).',
    ),
  pact: z
    .boolean()
    .default(false)
    .describe(
      'Pact of Embers: with a finished Rift Anchor, drag a Hell demon near one of your gates up to the Anchor and command it for a few turns.',
    ),
  start: z.object({
    mana: z.number().multipleOf(0.5).min(0).max(500),
    home: z
      .enum(['land', 'water', 'forest'])
      .default('land')
      .describe(
        'What the starting force brings to the map start: nothing (land), a pond (water: units afloat, buildings on its shore) or a wood (forest). Every side starts at its map start, the same distance from the enemy.',
      ),
    hall: Offset.extend({ defId: Id })
      .optional()
      .describe('Starting building; factions without buildings leave it out.'),
    army: z
      .array(
        Offset.extend({
          defId: Id,
          forest: z
            .boolean()
            .optional()
            .describe('Start in the forest on your half nearest the enemy, instead of at dx/dy.'),
        }),
      )
      .min(1),
    battle: z
      .array(Id)
      .optional()
      .describe(
        'The ready-made army for an Overworld skirmish (besides the Sovereign), tuned so the factions are even. A full game starts with it too, in front of the Sovereign and Builder. Left out: a mix picked by cost (skirmish) or none (full game).',
      ),
  }),
  hell: z
    .object({
      delverMove: z
        .number()
        .int()
        .min(1)
        .max(4)
        .nullable()
        .default(null)
        .describe('Light-footed: Delver move.'),
      hellsworn: z
        .boolean()
        .default(false)
        .describe('Half demon attraction while unhurt, double while Bloodied.'),
      offering: z.boolean().default(false).describe('Wardens can sacrifice themselves to put Heat on a hex.'),
      cleansing: z
        .boolean()
        .default(false)
        .describe(
          'Cleanse Husks; Delvers make no Sin (and wash 1 a turn from their well) and wash away Heat.',
        ),
      wanderingGate: z.boolean().default(false).describe('Gates are Gate-Shades that move 1 hex a turn.'),
    })
    .default({ delverMove: null, hellsworn: false, offering: false, cleansing: false, wanderingGate: false }),
});

export type FactionData = z.input<typeof FactionSchema>;

export type FactionDef = {
  id: string;
  name: string;
  blurb: string;
  units: Record<string, UnitDef>;
  buildings: Record<string, BuildingDef>;
  claimsRifts: boolean;
  /** Terrain its units cross at full speed. */
  stride: Stride[];
  /** Flat damage off each hit on its ground units in a forest. */
  forestGuard: number;
  /** Where its land units can embark: from its own bridges, or from any shore. */
  embark: 'bridge' | 'anywhere';
  /** Can perform the Pact of Embers (Cinder Throne). */
  pact: boolean;
  start: {
    mana: number;
    home: 'land' | 'water' | 'forest';
    hall?: { defId: string; dx: number; dy: number } | undefined;
    army: { defId: string; dx: number; dy: number; forest?: boolean | undefined }[];
    battle?: string[] | undefined;
  };
  hell: HellTraits;
};

/** Parse and cross-check faction data. Throws with every problem listed. */
export function loadFaction(data: unknown): FactionDef {
  const f = FactionSchema.parse(data);
  const problems: string[] = [];
  const units = Object.fromEntries(
    f.units.map((u) => [u.id, { ...u, faction: f.id, stride: f.stride } as UnitDef]),
  );
  const buildings = Object.fromEntries(
    f.buildings.map((b) => [b.id, { ...b, faction: f.id } as BuildingDef]),
  );
  if (Object.keys(units).length !== f.units.length) problems.push('duplicate unit ids');
  if (Object.keys(buildings).length !== f.buildings.length) problems.push('duplicate building ids');
  if (f.units.filter((u) => u.sovereign).length !== 1) problems.push('needs exactly one sovereign unit');
  const hasBuildings = f.buildings.some((b) => b.buildTurns > 0);
  if (hasBuildings && !f.units.some((u) => u.builder)) problems.push('needs a builder unit');
  const canTrain = f.buildings.some((b) => b.trains.length > 0) || f.units.some((u) => u.trains.length > 0);
  if (!canTrain) problems.push('nothing can train units (no building or unit with trains)');
  for (const u of f.units)
    for (const t of u.trains) if (!units[t]) problems.push(`${u.id} trains unknown unit ${t}`);
  for (const b of f.buildings) {
    for (const t of b.trains) if (!units[t]) problems.push(`${b.id} trains unknown unit ${t}`);
    if (b.upgradeOf && !buildings[b.upgradeOf])
      problems.push(`${b.id} upgrades unknown building ${b.upgradeOf}`);
  }
  if (f.start.hall && !buildings[f.start.hall.defId])
    problems.push(`start hall ${f.start.hall.defId} is not a building`);
  for (const a of f.start.army) if (!units[a.defId]) problems.push(`start army has unknown unit ${a.defId}`);
  if (!f.start.army.some((a) => units[a.defId]?.sovereign)) problems.push('start army needs the sovereign');
  for (const id of f.start.battle ?? [])
    if (!units[id] || units[id].sovereign) problems.push(`skirmish army has unknown or sovereign unit ${id}`);
  if (problems.length) throw new Error(`faction ${f.id}: ${problems.join('; ')}`);
  return {
    id: f.id,
    name: f.name,
    blurb: f.blurb,
    units,
    buildings,
    claimsRifts: f.claimsRifts,
    stride: f.stride,
    forestGuard: f.forestGuard,
    embark: f.embark,
    pact: f.pact,
    start: f.start,
    hell: f.hell,
  };
}

/** JSON Schema for faction files (input shape: defaults are optional). */
export function factionJsonSchema(): object {
  return {
    ...z.toJSONSchema(FactionSchema, { io: 'input' }),
    title: 'Mana faction',
    description: 'One faction for Mana. See docs/modding.md.',
  };
}
