import { z } from 'zod';

// ── Game commands (shape only; the engine checks legality) ──────────────────────────────────────

const Id = z.string().min(1).max(40);
const Vec = z.object({ x: z.number().finite(), y: z.number().finite() });
const Hex = z.object({ q: z.number().int(), r: z.number().int() });

const OwAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), unitId: Id, to: Vec }),
  z.object({ type: z.literal('attack'), unitId: Id, targetId: Id, riderId: Id.optional() }),
  z.object({ type: z.literal('moveAttack'), unitId: Id, targetId: Id }),
  z.object({ type: z.literal('order'), unitId: Id, to: Vec }),
  z.object({ type: z.literal('cancelOrder'), unitId: Id }),
  z.object({ type: z.literal('queue'), unitId: Id, defId: Id, pos: Vec }),
  z.object({ type: z.literal('build'), unitId: Id, defId: Id, pos: Vec }),
  z.object({ type: z.literal('train'), buildingId: Id, defId: Id, pos: Vec.optional() }),
  z.object({ type: z.literal('heal'), unitId: Id }),
  z.object({ type: z.literal('trainFrom'), unitId: Id, defId: Id, pos: Vec.optional() }),
  z.object({ type: z.literal('scorch'), unitId: Id, pos: Vec }),
  z.object({ type: z.literal('forage'), unitId: Id }),
  z.object({ type: z.literal('rite'), unitId: Id }),
  z.object({ type: z.literal('convert'), unitId: Id, targetId: Id }),
  z.object({ type: z.literal('board'), unitId: Id, carrierId: Id }),
  z.object({ type: z.literal('unload'), carrierId: Id, to: Vec, riderId: Id.optional() }),
  z.object({ type: z.literal('embark'), unitId: Id, to: Vec }),
  z.object({ type: z.literal('land'), unitId: Id, to: Vec }),
]);

const HellAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('spawn'), kind: z.enum(['delver', 'warden']), hex: Hex }),
  z.object({ type: z.literal('move'), unitId: Id, to: Hex }),
  z.object({ type: z.literal('attack'), unitId: Id, targetId: Id }),
  z.object({ type: z.literal('offering'), unitId: Id, hex: Hex }),
  z.object({ type: z.literal('cleanse'), unitId: Id, huskId: Id }),
  z.object({ type: z.literal('moveGate'), gateId: Id, to: Hex }),
]);

export const MatchCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ow'), cmd: OwAction }),
  z.object({ type: z.literal('enterHell') }),
  z.object({ type: z.literal('hell'), cmd: HellAction }),
  z.object({ type: z.literal('endTurn') }),
  z.object({ type: z.literal('pact') }),
  z.object({ type: z.literal('resign'), player: z.string().max(40) }),
]);
export type MatchCommandWire = z.infer<typeof MatchCommandSchema>;

// ── REST ────────────────────────────────────────────────────────────────────────────────────────

export const PlayerName = z.string().trim().min(1).max(24);

export const CreatePlayerRequest = z.object({ name: PlayerName });
export const PlayerResponse = z.object({
  playerId: z.string(),
  name: z.string(),
  token: z.string().optional(),
});
export type PlayerResponse = z.infer<typeof PlayerResponse>;

export const FactionId = z.string().min(1).max(24);
/**
 * The computer opponents people can pick. Faction bots play their own faction: "in character" plays
 * the faction's style, "strongest" is the setup that won most in the simulator.
 */
export const PLAY_BOTS = [
  { id: 'normal', label: 'Computer' },
  { id: 'easy', label: 'Computer, Easy' },
  { id: 'sky-flavour', label: 'Skyhold bot, in character', faction: 'concord' },
  { id: 'sky-optimal', label: 'Skyhold bot, strongest', faction: 'concord' },
  { id: 'cin-flavour', label: 'Cinder bot, in character', faction: 'cinder' },
  { id: 'cin-optimal', label: 'Cinder bot, strongest', faction: 'cinder' },
  { id: 'tide-flavour', label: 'Tidecourt bot, in character', faction: 'tidecourt' },
  { id: 'tide-optimal', label: 'Tidecourt bot, strongest', faction: 'tidecourt' },
  { id: 'thorn-flavour', label: 'Thornwild bot, in character', faction: 'thornwild' },
  { id: 'thorn-optimal', label: 'Thornwild bot, strongest', faction: 'thornwild' },
] as const satisfies readonly { id: string; label: string; faction?: string }[];
export type PlayBot = (typeof PLAY_BOTS)[number];
export const AiLevel = z.enum(PLAY_BOTS.map((b) => b.id) as [PlayBot['id'], ...PlayBot['id'][]]);
export type AiLevel = z.infer<typeof AiLevel>;
/** A bot's display name and the faction it plays (if it's a faction bot). */
export const playBot = (id: string): { id: string; label: string; faction?: string } | undefined =>
  PLAY_BOTS.find((b) => b.id === id);
export const CreateGameRequest = z.object({
  faction: FactionId.optional(),
  map: z.string().max(40).optional(),
  /** Play against the computer (on the server) instead of inviting someone. */
  vsAi: AiLevel.optional(),
  /** The computer's faction (default: a different one from yours). */
  aiFaction: FactionId.optional(),
  /** An Overworld skirmish: ready-made armies, no Hell. */
  battle: z.boolean().optional(),
});
export const JoinRequest = z.object({ invite: z.string().min(1).max(40), faction: FactionId.optional() });

export const SeatInfo = z.object({ seat: z.string(), name: z.string().nullable() });
export type SeatInfo = z.infer<typeof SeatInfo>;

export const GameSummary = z.object({
  gameId: z.string(),
  status: z.enum(['waiting', 'playing', 'ended']),
  seats: z.array(SeatInfo),
  yourSeat: z.string().nullable(),
  yourTurn: z.boolean(),
  factions: z.record(z.string(), z.string()),
  turn: z.number(),
  winner: z.string().nullable(),
  invite: z.string().nullable(),
  updatedAt: z.number(),
});
export type GameSummary = z.infer<typeof GameSummary>;

export const GameListResponse = z.object({ games: z.array(GameSummary) });

export const HealthResponse = z.object({ ok: z.literal(true), engineVersion: z.string() });
export type HealthResponse = z.infer<typeof HealthResponse>;

// ── WebSocket ───────────────────────────────────────────────────────────────────────────────────

/** Messages the client may send. Everything from the client is untrusted and parsed with these. */
export const ClientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), client: z.string().max(64), token: z.string().max(100).optional() }),
  z.object({ t: z.literal('ping'), n: z.number().int().nonnegative() }),
  z.object({ t: z.literal('sub'), gameId: Id }),
  z.object({
    t: z.literal('cmd'),
    gameId: Id,
    expectedVersion: z.number().int().nonnegative(),
    cmd: MatchCommandSchema,
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

/**
 * `view` and events are engine types (MatchState view, OwEvent[], HellEvent[]); they come from the
 * trusted server, so the client only checks the envelope.
 */
export const ServerMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('welcome'), engineVersion: z.string(), playerId: z.string().nullable() }),
  z.object({ t: z.literal('pong'), n: z.number().int(), serverTime: z.number() }),
  z.object({ t: z.literal('error'), reason: z.string() }),
  z.object({
    t: z.literal('view'),
    gameId: z.string(),
    version: z.number(),
    view: z.unknown(),
    game: GameSummary,
  }),
  z.object({
    t: z.literal('update'),
    gameId: z.string(),
    version: z.number(),
    view: z.unknown(),
    by: z.string(),
    cmd: MatchCommandSchema,
    owEvents: z.array(z.unknown()),
    hellEvents: z.array(z.unknown()),
    game: GameSummary,
  }),
  z.object({ t: z.literal('reject'), gameId: z.string(), reason: z.string(), version: z.number() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
