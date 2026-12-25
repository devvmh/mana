import type { RngState } from '../rng.ts';

export type Vec = { x: number; y: number };

export type TerrainKind = 'water' | 'forest' | 'cliff';
export type TerrainPoly = { kind: TerrainKind; points: Vec[] };

export type OwMap = {
  id: string;
  name: string;
  width: number;
  height: number;
  terrain: TerrainPoly[];
  /** One start point per player seat. */
  starts: Vec[];
  /** Rift sites: build a Rift Stone here for mana, then anchor it for a second Hellgate. */
  rifts: Vec[];
  /** Finished bridges (added and removed during play): ground can cross water on them, ships can't pass. */
  bridges?: Bridge[];
};

/** A bridge deck: the strip within halfWidth of segment a→b. */
export type Bridge = { id: string; a: Vec; b: Vec; halfWidth: number };

export type AttackType = 'melee' | 'ranged' | 'siege' | 'magic' | 'antiair';
export type ArmorType = 'light' | 'heavy' | 'air' | 'structure';
export type Keyword =
  'dash' | 'escape' | 'fortify' | 'stiff' | 'splash' | 'persist' | 'ambush' | 'burn' | 'heal' | 'convert';

export type UnitDef = {
  id: string;
  /** Owning faction id ('generic' for the M2–M4 roster). */
  faction: string;
  name: string;
  /** One-letter glyph for placeholder art. */
  glyph: string;
  radius: number;
  hp: number;
  move: number;
  /** Edge-to-edge attack range in world units. */
  range: number;
  attack: number;
  attackType: AttackType;
  armor: ArmorType;
  air: boolean;
  /** Surface movement: ground (default), naval (water only) or amphibious (both). */
  domain?: 'ground' | 'naval' | 'amphibious';
  keywords: Keyword[];
  sovereign: boolean;
  /** Can construct buildings. */
  builder: boolean;
  /** Mana to train. */
  cost: number;
  blurb: string;
};

/** What a building is for, so bots and UI can treat factions alike. */
export type BuildingRole =
  'hall' | 'barracks' | 'aerie' | 'granary' | 'riftStone' | 'riftAnchor' | 'harbor' | 'bridge';

export type BuildingDef = {
  id: string;
  faction: string;
  role: BuildingRole;
  name: string;
  glyph: string;
  radius: number;
  hp: number;
  cost: number;
  /** Owner turns until finished. */
  buildTurns: number;
  /** Unit defs this building can train once finished. */
  trains: string[];
  /** Extra Hell Food per turn. */
  foodBonus: number;
  /** Extra Hell Food cap. */
  foodCap?: number;
  /** Mana per turn. */
  manaIncome: number;
  /** Must be placed on a rift site. */
  onRift: boolean;
  /** Built by upgrading one of your finished buildings of this def in place. */
  upgradeOf: string | null;
  /** Opens a second Hellgate while it stands. */
  anchor: boolean;
  /** Must be placed on the shore (deep water close by), so it can launch ships. */
  coastal?: boolean;
  /** A bridge: placed on water, spans to the nearest banks. */
  bridge?: boolean;
  blurb: string;
};

/** A fire zone: enemy ground units ending their turn inside take damage. */
export type Burn = { id: string; owner: string; pos: Vec; r: number; damage: number; turnsLeft: number };

export type OwBuilding = {
  id: string;
  owner: string;
  defId: string;
  pos: Vec;
  hp: number;
  /** Owner turns until finished; 0 = finished. */
  remaining: number;
  trainedThisTurn: boolean;
  /** Bridges only: the deck's two ends. */
  span?: { a: Vec; b: Vec };
};

export type OwUnit = {
  id: string;
  owner: string;
  defId: string;
  pos: Vec;
  hp: number;
  movesLeft: number;
  hasAttacked: boolean;
  movedThisTurn: boolean;
  /** Fortified units take less damage: set when the unit ends its owner's turn without moving. */
  fortified: boolean;
};

export type OwState = {
  version: number;
  seed: string;
  rng: RngState;
  map: OwMap;
  turn: number;
  status: 'playing' | 'ended';
  winner: string | null;
  playerOrder: string[];
  activePlayer: string;
  units: Record<string, OwUnit>;
  buildings: Record<string, OwBuilding>;
  /** Faction per player. */
  factions: Record<string, string>;
  /** Ground fire zones (Burn keyword). */
  burns: Burn[];
  /** Treasury per player. Only matches (with Hell) earn and spend it. */
  mana: Record<string, number>;
  nextId: number;
};

export type OwCommand =
  | { type: 'move'; unitId: string; to: Vec }
  | { type: 'attack'; unitId: string; targetId: string }
  | { type: 'build'; unitId: string; defId: string; pos: Vec }
  | { type: 'train'; buildingId: string; defId: string }
  | { type: 'heal'; unitId: string }
  | { type: 'convert'; unitId: string; targetId: string }
  | { type: 'endTurn' };

export type OwEvent =
  | { t: 'drowned'; unitId: string }
  | { t: 'healed'; unitId: string; healed: { unitId: string; amount: number }[] }
  | { t: 'converted'; unitId: string; targetId: string; from: string; to: string }
  | { t: 'moved'; unitId: string; path: Vec[]; cost: number }
  | {
      t: 'attacked';
      attackerId: string;
      targetId: string;
      damage: number;
      killed: boolean;
      retaliation: number;
      attackerKilled: boolean;
    }
  | { t: 'splashed'; unitId: string; damage: number; killed: boolean }
  | { t: 'buildStarted'; buildingId: string; defId: string; owner: string; cost: number }
  | { t: 'buildingFinished'; buildingId: string; defId: string; owner: string }
  | { t: 'buildingDestroyed'; buildingId: string; defId: string; owner: string }
  | { t: 'trained'; unitId: string; defId: string; buildingId: string; cost: number }
  | { t: 'income'; player: string; amount: number }
  | { t: 'burnStarted'; burnId: string; pos: Vec; owner: string }
  | { t: 'burned'; unitId: string; damage: number; killed: boolean }
  | { t: 'turnStarted'; turn: number; player: string }
  | { t: 'gameEnded'; winner: string };

export type OwApplyResult = { ok: true; state: OwState; events: OwEvent[] } | { ok: false; error: string };
