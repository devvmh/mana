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
};

export type AttackType = 'melee' | 'ranged' | 'siege' | 'magic' | 'antiair';
export type ArmorType = 'light' | 'heavy' | 'air' | 'structure';
export type Keyword = 'dash' | 'escape' | 'fortify' | 'stiff' | 'splash' | 'persist' | 'ambush' | 'burn';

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
  keywords: Keyword[];
  sovereign: boolean;
  /** Can construct buildings. */
  builder: boolean;
  /** Mana to train. */
  cost: number;
  blurb: string;
};

/** What a building is for, so bots and UI can treat factions alike. */
export type BuildingRole = 'hall' | 'barracks' | 'aerie' | 'granary' | 'riftStone' | 'riftAnchor';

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
  /** Mana per turn. */
  manaIncome: number;
  /** Must be placed on a rift site. */
  onRift: boolean;
  /** Built by upgrading one of your finished buildings of this def in place. */
  upgradeOf: string | null;
  /** Opens a second Hellgate while it stands. */
  anchor: boolean;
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
  | { type: 'endTurn' };

export type OwEvent =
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
