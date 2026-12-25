import { NO_TRAITS } from '../hell/types.ts';
import { GENERIC_BUILDINGS, GENERIC_ROSTER, MATCH_START } from '../overworld/roster.ts';
import type { BuildingDef, UnitDef } from '../overworld/types.ts';
import { CINDER, CONCORD, TIDECOURT } from './data.ts';
import { type FactionDef, loadFaction } from './schema.ts';

export * from './data.ts';
export * from './schema.ts';

/** The M2–M4 mirror roster, still used by the skirmish and as the default match faction. */
export const GENERIC_FACTION: FactionDef = {
  id: 'generic',
  name: 'Mirror (generic)',
  blurb: 'The shared roster from the early milestones.',
  units: GENERIC_ROSTER,
  buildings: GENERIC_BUILDINGS,
  start: { mana: MATCH_START.mana, hall: { defId: 'hall', ...MATCH_START.hall }, army: MATCH_START.army },
  hell: { ...NO_TRAITS },
};

export const FACTIONS: Record<string, FactionDef> = {
  generic: GENERIC_FACTION,
  concord: loadFaction(CONCORD),
  cinder: loadFaction(CINDER),
  tidecourt: loadFaction(TIDECOURT),
};

/** Factions offered in lobbies. */
export const PLAYABLE_FACTIONS = ['concord', 'cinder', 'tidecourt'] as const;

/** Every unit and building def across factions (ids are globally unique). */
export const UNIT_DEFS: Record<string, UnitDef> = Object.assign(
  {},
  ...Object.values(FACTIONS).map((f) => f.units),
);
export const BUILDING_DEFS: Record<string, BuildingDef> = Object.assign(
  {},
  ...Object.values(FACTIONS).map((f) => f.buildings),
);

export function factionOf(id: string | undefined): FactionDef {
  return FACTIONS[id ?? 'generic'] ?? GENERIC_FACTION;
}
