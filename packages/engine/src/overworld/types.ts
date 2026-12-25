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
};

export type AttackType = 'melee' | 'ranged' | 'siege' | 'magic' | 'antiair';
export type ArmorType = 'light' | 'heavy' | 'air' | 'structure';
export type Keyword = 'dash' | 'escape' | 'fortify' | 'stiff' | 'splash';

export type UnitDef = {
  id: string;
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
  blurb: string;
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
  nextId: number;
};

export type OwCommand =
  | { type: 'move'; unitId: string; to: Vec }
  | { type: 'attack'; unitId: string; targetId: string }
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
  | { t: 'turnStarted'; turn: number; player: string }
  | { t: 'gameEnded'; winner: string };

export type OwApplyResult = { ok: true; state: OwState; events: OwEvent[] } | { ok: false; error: string };
