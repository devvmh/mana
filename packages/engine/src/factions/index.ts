import { NO_TRAITS } from '../hell/types.ts';
import { DEMON_ROSTER, GENERIC_BUILDINGS, GENERIC_ROSTER, MATCH_START } from '../overworld/roster.ts';
import type { BuildingDef, UnitDef } from '../overworld/types.ts';
import cinder from './cinder/faction.json' with { type: 'json' };
import concord from './concord/faction.json' with { type: 'json' };
import thornwild from './thornwild/faction.json' with { type: 'json' };
import tidecourt from './tidecourt/faction.json' with { type: 'json' };
import { type FactionData, type FactionDef, loadFaction } from './schema.ts';

export * from './schema.ts';

/** The M2–M4 mirror roster, still used by the skirmish and as the default match faction. */
export const GENERIC_FACTION: FactionDef = {
  id: 'generic',
  name: 'Mirror (generic)',
  blurb: 'The shared roster from the early milestones.',
  units: GENERIC_ROSTER,
  buildings: GENERIC_BUILDINGS,
  claimsRifts: false,
  stride: [],
  forestGuard: 0,
  embark: 'bridge',
  embarkCost: 1,
  pact: false,
  start: {
    mana: MATCH_START.mana,
    home: 'land',
    hall: { defId: 'hall', ...MATCH_START.hall },
    army: MATCH_START.army,
  },
  hell: { ...NO_TRAITS },
};

/**
 * Built-in factions. Each lives in its own folder as a single faction.json (see docs/modding.md):
 * to add one, drop in a folder and list it here.
 */
// Raw data, typed for convenience; loadFaction is what actually checks it.
export const CONCORD = concord as unknown as FactionData;
export const CINDER = cinder as unknown as FactionData;
export const TIDECOURT = tidecourt as unknown as FactionData;
export const THORNWILD = thornwild as unknown as FactionData;

export const FACTIONS: Record<string, FactionDef> = {
  generic: GENERIC_FACTION,
  concord: loadFaction(CONCORD),
  cinder: loadFaction(CINDER),
  tidecourt: loadFaction(TIDECOURT),
  thornwild: loadFaction(THORNWILD),
};

/** Factions offered in lobbies. */
export const PLAYABLE_FACTIONS = ['concord', 'cinder', 'tidecourt', 'thornwild'] as const;

/** Every unit and building def across factions (ids are globally unique). */
export const UNIT_DEFS: Record<string, UnitDef> = Object.assign(
  {},
  ...Object.values(FACTIONS).map((f) => f.units),
  DEMON_ROSTER,
);
/**
 * Units that were renamed: old id → new. Saved games, online games and replays still name the
 * old id, so it stays as a hidden alias (looked up, never listed).
 */
export const RENAMED_UNITS: Record<string, string> = { 'sky-griffon': 'sky-gryphon' };
for (const [old, id] of Object.entries(RENAMED_UNITS)) {
  const def = UNIT_DEFS[id];
  if (!def) continue;
  Object.defineProperty(UNIT_DEFS, old, { value: def, enumerable: false });
  const f = FACTIONS[def.faction ?? ''];
  if (f) Object.defineProperty(f.units, old, { value: def, enumerable: false });
}
export const BUILDING_DEFS: Record<string, BuildingDef> = Object.assign(
  {},
  ...Object.values(FACTIONS).map((f) => f.buildings),
);

export function factionOf(id: string | undefined): FactionDef {
  return FACTIONS[id ?? 'generic'] ?? GENERIC_FACTION;
}

/**
 * Simulation only: add (or replace) a faction at runtime, with its units and buildings, so the
 * simulator can try generated factions (see packages/sim/src/chimera.ts). Proper runtime mod
 * loading is planned for M12.
 */
export function registerFaction(data: unknown): FactionDef {
  const f = loadFaction(data);
  const old = FACTIONS[f.id];
  if (old) {
    for (const id of Object.keys(old.units)) delete UNIT_DEFS[id];
    for (const id of Object.keys(old.buildings)) delete BUILDING_DEFS[id];
  }
  for (const id of [...Object.keys(f.units), ...Object.keys(f.buildings)])
    if (UNIT_DEFS[id] || BUILDING_DEFS[id]) throw new Error(`registerFaction ${f.id}: id ${id} is taken`);
  FACTIONS[f.id] = f;
  Object.assign(UNIT_DEFS, f.units);
  Object.assign(BUILDING_DEFS, f.buildings);
  return f;
}
