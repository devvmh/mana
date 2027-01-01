import type { RngState } from '../rng.ts';

export type Vec = { x: number; y: number };

/**
 * Terrain polygons. Water and forest are unions of their polygons. `land` cuts dry ground out of
 * water (islands), and `clearing` cuts open ground out of forest: a hole needs no fiddly shapes.
 */
export type TerrainKind = 'water' | 'forest' | 'land' | 'clearing';
// The client paints terrain in list order, so list what lies on top last (a lake after the
// clearing it sits in, a wood after the island it grows on).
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
  | 'dash'
  | 'escape'
  | 'fortify'
  | 'stiff'
  | 'swarm'
  | 'splash'
  | 'persist'
  | 'ambush'
  | 'camouflage'
  | 'burn'
  | 'flammable'
  | 'heal'
  | 'convert'
  | 'forage'
  | 'rite';

/** Terrain a faction's units cross at full speed (most units are slowed there). */
export type Stride = 'forest' | 'beach' | 'water';

export type UnitDef = {
  id: string;
  /** Owning faction id ('generic' for the M2–M4 roster). */
  faction: string;
  /** Too big to push through forests at all. */
  bulky?: boolean;
  /** Damage multiplier against buildings and bridges (siege power), on top of the attack type's. */
  vsBuildings?: number | undefined;
  /** Can hit fliers at this multiplier whatever its attack type (the Leviathan's flak). */
  vsAir?: number | undefined;
  /** Hits anything on the water (ships, sea beasts, embarked units) at this multiplier. */
  vsNaval?: number | undefined;
  /** Mana for this unit to embark (default EMBARK_COST). */
  embarkCost?: number | undefined;
  /** Terrain this unit crosses at full speed (from its faction). */
  stride?: Stride[];
  /** Speed multiplier out of the water (the Leviathan's 1/4: a crawl ashore). */
  landSpeed?: number | undefined;
  name: string;
  /** One-letter glyph for placeholder art. */
  glyph: string;
  radius: number;
  hp: number;
  move: number;
  /** Edge-to-edge attack range in world units. */
  range: number;
  /** Extra Hell Food per turn, and Food cap, while this unit lives (Tidecourt's Fishing Boat). */
  foodBonus?: number | undefined;
  foodCap?: number | undefined;
  attack: number;
  attackType: AttackType;
  armor: ArmorType;
  air: boolean;
  /** Mobile trainers (Thornwild Elders): unit defs this unit can call up beside itself, at their plain cost. */
  trains?: string[];
  /** Surface movement: ground (default), naval (water only) or amphibious (both). */
  domain?: 'ground' | 'naval' | 'amphibious';
  keywords: Keyword[];
  sovereign: boolean;
  /** Can construct buildings. */
  builder: boolean;
  /** Mana to train (each, when trained in batches). */
  cost: number;
  /** Trained this many at a time, for cost × batch. */
  batch?: number | undefined;
  /** Water it crosses hardens into a lava crust (a walkable deck) lasting this many of its owner's turns. */
  crust?: number | undefined;
  blurb: string;
};

/** What a building is for, so bots and UI can treat factions alike. */
export type BuildingRole =
  'hall' | 'barracks' | 'aerie' | 'granary' | 'riftStone' | 'riftAnchor' | 'harbor' | 'bridge' | 'crust';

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
  /** Must be placed on a rift site. */
  onRift: boolean;
  /** Built by upgrading one of your finished buildings of this def in place. */
  upgradeOf: string | null;
  /** Opens a second Hellgate while it stands. */
  anchor: boolean;
  /** Must be placed on the shore (deep water close by), so it can launch ships. */
  coastal?: boolean;
  /** Must be placed on open water (its whole footprint afloat). */
  onWater?: boolean;
  /** A bridge: placed on water, spans to the nearest banks. */
  bridge?: boolean;
  /** Must have water within this distance of its edge. */
  nearWater?: number | undefined;
  /** Must have a forest within this distance of its edge. */
  nearForest?: number | undefined;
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
  /** A lava crust: the owner's turns before it sinks (it goes at the start of the last). */
  expires?: number;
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
  /** Fire already burned it this turn (walking through one): fire hurts at most once a turn. */
  burned?: boolean | undefined;
  /** Fortified units take less damage: set when the unit ends its owner's turn without moving. */
  fortified: boolean;
  /**
   * A standing move order: at the end of each of its owner's Overworld phases, the unit walks as
   * far as it can toward here, until it arrives or the order is cancelled.
   */
  order?: Vec;
  /**
   * A queued job: a builder walks (on `order`) to build `defId` at `pos`, starting it the turn it
   * arrives; an Elder walks to `pos` and calls up `defId` there. Waits if mana is short.
   */
  queued?: { defId: string; pos: Vec };
  /** When its standing order or job was given (from OwState.orders): orders walk first-given first. */
  orderedAt?: number | undefined;
  /** Sent with others in one group order: the group walks at its slowest member's pace. */
  group?: number | undefined;
  /**
   * A standing order across water for a land unit: walk to `stand`, take to the water at `launch`,
   * sail to `landAt`, come ashore, then walk on to the order.
   */
  voyage?: { stand: Vec; launch: Vec; landAt: Vec } | undefined;
  /**
   * Overworld demons: whose turn it acts after (the player whose gate fell, or whose Pact ran
   * out), and the Hell lair it returns to if killed (only demons dragged out of Hell have one).
   */
  demon?: { releasedBy: string; lair?: { q: number; r: number } };
  /** Camouflage: it struck from the trees and was seen. Cleared when it next moves. */
  revealed?: boolean;
  /** Pact of Embers: commanded by its owner until the start of their turn `until`, then it breaks free. */
  pact?: { until: number };
  /** A land unit afloat in its own boat (it embarked): it sails, fights from the water, and lands again. */
  embarked?: boolean;
};

export type Rite = { id: string; owner: string; pos: Vec };

export type OwState = {
  version: number;
  /** A count of standing orders and jobs given, to walk them in the order they were given. */
  orders?: number | undefined;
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
  /** Rites (Thornwild): a rift site consecrated by the Elder Mother; raises a second Gate-Shade. */
  rites?: Rite[];
  /** Rift claims (factions with claimsRifts): a site stays claimed until an enemy ground unit ends a turn on it. */
  claims?: { owner: string; pos: Vec }[];
  /** Treasury per player. Only matches (with Hell) earn and spend it. */
  mana: Record<string, number>;
  nextId: number;
};

export type OwCommand =
  | { type: 'move'; unitId: string; to: Vec }
  | { type: 'attack'; unitId: string; targetId: string }
  /** Set a standing move order (multi-turn), or replace one. */
  | { type: 'order'; unitId: string; to: Vec }
  | { type: 'cancelOrder'; unitId: string }
  /**
   * Send several units to one place together: each gets its own spot round `to` (the group's
   * shape, closed up), and they walk at the slowest one's pace, now and on later turns.
   */
  | { type: 'groupOrder'; unitIds: string[]; to: Vec }
  /** Walk there over as many turns as it takes, then build (builders) or call up (Elders) defId. */
  | { type: 'queue'; unitId: string; defId: string; pos: Vec }
  /** Move to the cheapest spot in range of the target, then attack it (one click in the client). */
  | { type: 'moveAttack'; unitId: string; targetId: string }
  | { type: 'build'; unitId: string; defId: string; pos: Vec }
  /** `pos`: where the new unit stands (near the building); left out, the first clear spot. */
  | { type: 'train'; buildingId: string; defId: string; pos?: Vec | undefined }
  | { type: 'heal'; unitId: string }
  | { type: 'trainFrom'; unitId: string; defId: string; pos?: Vec | undefined }
  /** A Burn unit's attack on open ground: it sets the spot alight. */
  | { type: 'scorch'; unitId: string; pos: Vec }
  | { type: 'forage'; unitId: string }
  | { type: 'rite'; unitId: string }
  | { type: 'convert'; unitId: string; targetId: string }
  /** A land unit takes to the water at `to` (from on one of its bridges, or any shore for some factions), for a little mana. */
  | { type: 'embark'; unitId: string; to: Vec }
  /** An embarked unit goes ashore at `to`, on land beside it. */
  | { type: 'land'; unitId: string; to: Vec }
  | { type: 'endTurn' };

export type OwEvent =
  | { t: 'called'; unitId: string; defId: string; trainerId: string; cost: number }
  | { t: 'foraged'; unitId: string; player: string; food: number }
  | { t: 'riteBegun'; riteId: string; owner: string; pos: Vec; cost: number }
  | { t: 'riteBroken'; riteId: string; owner: string }
  | { t: 'riftClaimed'; owner: string; pos: Vec }
  | { t: 'orderSet'; unitId: string; to: Vec }
  | { t: 'orderDone'; unitId: string }
  | { t: 'orderBlocked'; unitId: string }
  | { t: 'queued'; unitId: string; defId: string; pos: Vec }
  | { t: 'demonRisen'; unitId: string; pos: Vec; releasedBy: string; pact: boolean }
  | { t: 'demonFree'; unitId: string; from: string }
  | { t: 'demonSlain'; unitId: string; lair?: { q: number; r: number } }
  | { t: 'queueDropped'; unitId: string; defId: string; reason: string }
  | { t: 'claimBroken'; owner: string; pos: Vec }
  | { t: 'drowned'; unitId: string }
  | { t: 'embarked'; unitId: string; pos: Vec; cost: number }
  | { t: 'landed'; unitId: string; pos: Vec }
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
  /** A lava crust cooled and sank (a buildingDestroyed follows). */
  | { t: 'crustSank'; buildingId: string }
  | { t: 'trained'; unitId: string; defId: string; buildingId: string; cost: number }
  | { t: 'income'; player: string; amount: number }
  | { t: 'burnStarted'; burnId: string; pos: Vec; owner: string }
  | { t: 'scorched'; unitId: string; pos: Vec }
  | { t: 'burned'; unitId: string; damage: number; killed: boolean }
  | { t: 'turnStarted'; turn: number; player: string }
  /** `resigned`: the player who gave up, when that is how it ended. */
  | { t: 'gameEnded'; winner: string; resigned?: string | undefined };

export type OwApplyResult = { ok: true; state: OwState; events: OwEvent[] } | { ok: false; error: string };
