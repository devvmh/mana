import type { Hex, HexKey } from '../hex.ts';
import type { RngState } from '../rng.ts';
import type { HellTuning } from './tuning.ts';

export type PlayerId = string;
export type UnitKind = 'delver' | 'warden';

export type HellUnit = {
  id: string;
  owner: PlayerId;
  kind: UnitKind;
  hex: Hex;
  hp: number;
  movesLeft: number;
  hasAttacked: boolean;
  /** Units can't act on the turn they spawn. */
  spawnedTurn: number;
  /** Bloodied while state.turn <= bloodiedUntil. */
  bloodiedUntil: number;
  /**
   * Moved, spawned or fought on its owner's latest turn (cleared when that player's next turn
   * starts). A unit that stays still, and isn't harvesting, has no scent of its own.
   */
  stirred?: boolean;
};

/** A unit a demon corrupted while it stood on a well. Neutral; blocks the well and emits Heat. */
export type Husk = { id: string; hex: Hex; hp: number };

/** A lesser demon hatched from a well with too much Sin. Killable. */
export type Larva = { id: string; hex: Hex; hp: number };

export type Demon = {
  id: string;
  kind: 'resident' | 'wanderer';
  hex: Hex;
  /** Where a resident started (no lair: it roams freely). A slain one comes back here. */
  lair: Hex | null;
  /**
   * Moved during this turn's demon phases. It can't strike again until a player has had a turn,
   * so a demon that walks up to you always gives you a chance to get away.
   */
  movedThisTurn?: boolean;
  /** Wanderers head for this edge hex and leave. */
  exit: Hex | null;
  /** Wanderers: demon phases in a row it couldn't move. At 2 it fades back out through the rift. */
  stuck?: number;
};

export type Gate = {
  id: string;
  owner: PlayerId;
  hex: Hex;
  seal: number;
  /** Set while the gate is overrun: it reopens at the start of this turn. */
  reopenTurn: number | null;
  /** Gate-Shade (Thornwild's Wandering Gate): moves 1 hex a turn; reforms at `home` after an overrun. */
  mobile?: boolean;
  home?: Hex;
  /** Round it last moved (one step per turn). */
  movedTurn?: number;
};

export type Well = { hex: Hex; yield: number };

export type HellPlayerStats = {
  harvested: number;
  burst: number;
  devoured: number;
  corrupted: number;
  killedByLarvae: number;
  larvaeKilled: number;
  husksCleared: number;
  overruns: number;
  spawned: number;
  /** Enemy player units killed in Hell combat (two-player matches). */
  unitsKilled: number;
};

/** Faction twists in Hell (docs/game-design.md §8). */
export type HellTraits = {
  /** Light-footed (Concord): Delver move override. */
  delverMove: number | null;
  /** Hellsworn (Cinder): half attraction (rounded down) while not Bloodied, double while Bloodied. */
  hellsworn: boolean;
  /** Offering (Cinder): Wardens can sacrifice themselves to put Heat on a hex. */
  offering: boolean;
  /** Cleansing (Tidecourt): cleanse adjacent Husks; Delvers make no Sin (and wash some away) and wash away Heat. */
  cleansing?: boolean;
  /** Wandering Gate (Thornwild): gates are Gate-Shades that move 1 hex a turn. */
  wanderingGate?: boolean;
};

export const NO_TRAITS: HellTraits = {
  delverMove: null,
  hellsworn: false,
  offering: false,
  cleansing: false,
  wanderingGate: false,
};

export type HellPlayer = {
  id: PlayerId;
  food: number;
  /** Total mana gathered in Hell (harvest + bursts). In matches the treasury lives in the Overworld. */
  mana: number;
  /** Extra Food per turn from Overworld investment (Granaries). */
  foodBonus: number;
  /** Extra Food cap from Overworld buildings (Granaries). */
  foodCapBonus?: number;
  traits: HellTraits;
  stats: HellPlayerStats;
};

export type HellMap = {
  radius: number;
  wells: Record<HexKey, Well>;
  /** Demon starting positions (named lairs for saved-game compatibility; they're plain hexes). */
  lairs: Hex[];
  gateHexes: Hex[];
  /** Per seat: where a Rift Anchor opens that player's second Hellgate. */
  anchorHexes: Hex[];
};

export type HellState = {
  version: number;
  seed: string;
  /** Hidden randomness. Stripped from player views once games are online. */
  rng: RngState;
  tuning: HellTuning;
  map: HellMap;
  /** Player turns elapsed, starting at 1. */
  turn: number;
  maxTurns: number;
  status: 'playing' | 'ended';
  playerOrder: PlayerId[];
  activePlayer: PlayerId;
  players: Record<PlayerId, HellPlayer>;
  units: Record<string, HellUnit>;
  husks: Record<string, Husk>;
  larvae: Record<string, Larva>;
  demons: Demon[];
  gates: Gate[];
  heat: Record<HexKey, number>;
  sin: Record<HexKey, number>;
  wanderer: { odds: number; crack: Hex | null; arrivals: number };
  nextId: number;
};

export type HellCommand =
  | { type: 'spawn'; kind: UnitKind; hex: Hex }
  | { type: 'move'; unitId: string; to: Hex }
  | { type: 'attack'; unitId: string; targetId: string }
  | { type: 'offering'; unitId: string; hex: Hex }
  | { type: 'cleanse'; unitId: string; huskId: string }
  | { type: 'moveGate'; gateId: string; to: Hex }
  | { type: 'endTurn' };

export type HellEvent =
  | { t: 'spawned'; unitId: string; kind: UnitKind; hex: Hex }
  | { t: 'moved'; unitId: string; path: Hex[] }
  | { t: 'attacked'; attackerId: string; targetId: string; damage: number; killed: boolean }
  | { t: 'offering'; unitId: string; hex: Hex; heat: number }
  | { t: 'resupplied'; player: string; amount: number }
  | { t: 'gateMoved'; gateId: string; from: Hex; to: Hex }
  | { t: 'cleansed'; unitId: string; huskId: string; hex: Hex }
  | { t: 'harvested'; unitId: string; hex: Hex; amount: number }
  | { t: 'larvaHatched'; larvaId: string; hex: Hex }
  | { t: 'demonPhase'; index: number }
  | { t: 'demonMoved'; demonId: string; path: Hex[] }
  | { t: 'devoured'; demonId: string; unitId: string; hex: Hex }
  | { t: 'corrupted'; demonId: string; unitId: string; huskId: string; hex: Hex }
  | { t: 'larvaMoved'; larvaId: string; path: Hex[] }
  | { t: 'larvaDevoured'; demonId: string; larvaId: string; hex: Hex }
  | { t: 'larvaAttacked'; larvaId: string; unitId: string; damage: number; killed: boolean; hex: Hex }
  | { t: 'gateBattered'; gateId: string; seal: number }
  | { t: 'gateOverrun'; gateId: string; burst: number }
  /** Pact of Embers: a demon dragged up into the Overworld. */
  | { t: 'demonPulled'; demonId: string; hex: Hex }
  | { t: 'gateReopened'; gateId: string }
  | { t: 'riftCrack'; hex: Hex }
  | { t: 'wandererArrived'; demonId: string; hex: Hex }
  | { t: 'wandererLeft'; demonId: string }
  | { t: 'turnStarted'; turn: number }
  | { t: 'gameEnded'; score: number };

export type ApplyResult = { ok: true; state: HellState; events: HellEvent[] } | { ok: false; error: string };
