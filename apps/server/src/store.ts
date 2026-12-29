import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  activePlayer,
  applyMatchCommand,
  type HellEvent,
  type MatchCommand,
  type MatchReplay,
  type MatchState,
  newMatch,
  type OwEvent,
  OW_MAPS,
  PLAYABLE_FACTIONS,
  replayMatch,
} from '@mana/engine';
import type { GameSummary } from '@mana/shared';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status TEXT NOT NULL,
  config TEXT NOT NULL, seed TEXT NOT NULL, current_version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seats (
  game_id TEXT NOT NULL, seat TEXT NOT NULL, player_id TEXT, invite_code TEXT NOT NULL,
  PRIMARY KEY (game_id, seat)
);
CREATE INDEX IF NOT EXISTS seats_player ON seats(player_id);
CREATE TABLE IF NOT EXISTS commands (
  game_id TEXT NOT NULL, version INTEGER NOT NULL, player_id TEXT NOT NULL, command TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (game_id, version)
);
CREATE TABLE IF NOT EXISTS snapshots (
  game_id TEXT NOT NULL, version INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY (game_id, version)
);
`;

const playable = (f: string | undefined): string | undefined =>
  (PLAYABLE_FACTIONS as readonly string[]).includes(f ?? '') ? f : undefined;

const id = (bytes = 9) => randomBytes(bytes).toString('base64url');
/**
 * A code people may read out or retype (game ids, invites): lowercase letters and digits, no
 * look-alikes (l, o, 0, 1). About 40 bits at 8 characters.
 */
const CODE_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
const code = (n = 8) => [...randomBytes(n)].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
/** An invite as typed: case, spaces and punctuation don't matter. */
const sameInvite = (a: string, b: string) => {
  const norm = (s: string) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return norm(a) === norm(b);
};
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export type Player = { id: string; name: string };
type GameRow = {
  id: string;
  status: string;
  seed: string;
  current_version: number;
  updated_at: number;
  config: string;
};
import { type AiLevel, playBot } from '@mana/shared';
export type { AiLevel };
/** A game against the computer: which seat it plays, and how well. */
export type AiSeat = { seat: string; level: AiLevel };
type SeatRow = { seat: string; player_id: string | null; invite_code: string; name: string | null };

export type ApplyOutcome =
  | { ok: true; state: MatchState; owEvents: OwEvent[]; hellEvents: HellEvent[]; seat: string }
  | { ok: false; error: string; version: number };

/**
 * Persistence and rules for online games. SQLite holds players, games, seats, the command log and
 * snapshots; live games are cached in memory. Loading = latest snapshot + replay of later commands.
 */
export class GameStore {
  private readonly db: DatabaseSync;
  private readonly live = new Map<string, MatchState>();
  /** Write a snapshot every this many commands (and at every end of turn). */
  private readonly snapshotEvery = 50;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ── Players ──

  createPlayer(name: string): Player & { token: string } {
    const player = { id: id(), name, token: id(24) };
    this.db
      .prepare('INSERT INTO players (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(player.id, name, hashToken(player.token), Date.now());
    return player;
  }

  playerByToken(token: string | undefined | null): Player | null {
    if (!token) return null;
    const row = this.db.prepare('SELECT id, name FROM players WHERE token_hash = ?').get(hashToken(token)) as
      Player | undefined;
    return row ?? null;
  }

  renamePlayer(playerId: string, name: string) {
    this.db.prepare('UPDATE players SET name = ? WHERE id = ?').run(name, playerId);
  }

  // ── Games ──

  /** The computer's player row (one per level), created on first use. */
  private computer(level: AiLevel): Player {
    const pid = `computer-${level}`;
    const name = playBot(level)?.label ?? 'Computer';
    this.db
      .prepare('INSERT OR IGNORE INTO players (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(pid, name, hashToken(id(24)), Date.now());
    return { id: pid, name };
  }

  createGame(
    creator: Player,
    faction?: string,
    mapId?: string,
    ai?: { level: AiLevel; faction?: string },
    battle = false,
  ): { gameId: string; invite: string } {
    const gameId = code();
    const seed = id(12);
    const mine = playable(faction) ?? PLAYABLE_FACTIONS[0];
    // The joiner may pick their own faction; until then they default to the other one.
    const theirs =
      playable(ai?.faction ?? (ai ? playBot(ai.level)?.faction : undefined)) ??
      PLAYABLE_FACTIONS.find((f) => f !== mine) ??
      mine;
    const bot = ai ? this.computer(ai.level) : null;
    const map = OW_MAPS[mapId ?? ''];
    const state = newMatch({
      seed,
      factions: { p1: mine, p2: theirs },
      ...(map ? { map } : {}),
      ...(battle ? { battle: true } : {}),
    });
    const invite = code();
    const now = Date.now();
    this.tx(() => {
      this.db
        .prepare(
          'INSERT INTO games (id, created_at, updated_at, status, config, seed, current_version) VALUES (?, ?, ?, ?, ?, ?, 0)',
        )
        .run(
          gameId,
          now,
          now,
          bot ? 'playing' : 'waiting',
          JSON.stringify({ mode: 'match', ...(ai ? { ai: { seat: 'p2', level: ai.level } } : {}) }),
          seed,
        );
      const seat = this.db.prepare(
        'INSERT INTO seats (game_id, seat, player_id, invite_code) VALUES (?, ?, ?, ?)',
      );
      seat.run(gameId, 'p1', creator.id, code());
      seat.run(gameId, 'p2', bot?.id ?? null, invite);
      this.db
        .prepare('INSERT INTO snapshots (game_id, version, state) VALUES (?, 0, ?)')
        .run(gameId, JSON.stringify(state));
    });
    this.live.set(gameId, state);
    return { gameId, invite };
  }

  /** Take the open seat with the invite code. Re-joining your own game is a no-op. */
  join(
    gameId: string,
    invite: string,
    player: Player,
    faction?: string,
  ): { ok: true; seat: string } | { ok: false; error: string } {
    const seats = this.seats(gameId);
    if (seats.length === 0) return { ok: false, error: 'no such game' };
    const mine = seats.find((s) => s.player_id === player.id);
    if (mine) return { ok: true, seat: mine.seat };
    const seat = seats.find((s) => !!s.invite_code && sameInvite(s.invite_code, invite));
    if (!seat) return { ok: false, error: 'invalid invite' };
    if (seat.player_id) return { ok: false, error: 'that seat is taken' };
    const current = this.load(gameId);
    const pick = playable(faction);
    let rebuilt: MatchState | null = null;
    if (current && pick && current.version === 0 && current.ow.factions[seat.seat] !== pick) {
      // Nothing has been played yet: rebuild the opening with the joiner's faction.
      rebuilt = newMatch({
        map: current.ow.map,
        seed: this.game(gameId)!.seed,
        factions: { ...current.ow.factions, [seat.seat]: pick },
        // A skirmish stays a skirmish.
        ...(current.battle ? { battle: true } : {}),
      });
    }
    this.tx(() => {
      this.db
        .prepare('UPDATE seats SET player_id = ? WHERE game_id = ? AND seat = ?')
        .run(player.id, gameId, seat.seat);
      if (rebuilt) {
        this.db
          .prepare('INSERT OR REPLACE INTO snapshots (game_id, version, state) VALUES (?, 0, ?)')
          .run(gameId, JSON.stringify(rebuilt));
      }
      if (seats.every((s) => s.player_id || s.seat === seat.seat)) {
        this.db
          .prepare("UPDATE games SET status = 'playing', updated_at = ? WHERE id = ?")
          .run(Date.now(), gameId);
      }
    });
    if (rebuilt) this.live.set(gameId, rebuilt);
    return { ok: true, seat: seat.seat };
  }

  private game(gameId: string): GameRow | undefined {
    return this.db
      .prepare('SELECT id, status, seed, current_version, updated_at, config FROM games WHERE id = ?')
      .get(gameId) as GameRow | undefined;
  }

  /** The computer's seat in this game, if it's against the computer. */
  aiSeat(gameId: string): AiSeat | null {
    const g = this.game(gameId);
    if (!g) return null;
    try {
      const c = JSON.parse(g.config) as { ai?: AiSeat };
      return c.ai ?? null;
    } catch {
      return null;
    }
  }

  seedOf(gameId: string): string | null {
    return this.game(gameId)?.seed ?? null;
  }

  /** Games against the computer that are still being played (to pick up after a restart). */
  liveAiGames(): string[] {
    const rows = this.db.prepare("SELECT id, config FROM games WHERE status = 'playing'").all() as {
      id: string;
      config: string;
    }[];
    return rows.filter((r) => r.config.includes('"ai"')).map((r) => r.id);
  }

  /**
   * The game a typed id means: exact, else the one game whose id matches ignoring case (links get
   * retyped and auto-capitalised). Null if none, or if it's ambiguous.
   */
  resolveGameId(raw: string): string | null {
    const typed = raw.trim();
    if (this.game(typed)) return typed;
    const rows = this.db.prepare('SELECT id FROM games WHERE lower(id) = lower(?) LIMIT 2').all(typed) as {
      id: string;
    }[];
    return rows.length === 1 ? rows[0]!.id : null;
  }

  /** Seats nobody has taken yet. */
  openSeats(gameId: string): string[] {
    return this.seats(gameId)
      .filter((s) => !s.player_id)
      .map((s) => s.seat);
  }

  private seats(gameId: string): SeatRow[] {
    return this.db
      .prepare(
        'SELECT s.seat, s.player_id, s.invite_code, p.name FROM seats s LEFT JOIN players p ON p.id = s.player_id WHERE s.game_id = ? ORDER BY s.seat',
      )
      .all(gameId) as SeatRow[];
  }

  seatOf(gameId: string, playerId: string): string | null {
    return this.seats(gameId).find((s) => s.player_id === playerId)?.seat ?? null;
  }

  /** The current authoritative state (cached, or snapshot + replay). */
  load(gameId: string): MatchState | null {
    const cached = this.live.get(gameId);
    if (cached) return cached;
    const g = this.game(gameId);
    if (!g) return null;
    const snap = this.db
      .prepare('SELECT version, state FROM snapshots WHERE game_id = ? ORDER BY version DESC LIMIT 1')
      .get(gameId) as { version: number; state: string } | undefined;
    let state: MatchState;
    if (snap) {
      state = JSON.parse(snap.state) as MatchState;
      const rest = this.db
        .prepare('SELECT command FROM commands WHERE game_id = ? AND version > ? ORDER BY version')
        .all(gameId, snap.version) as { command: string }[];
      for (const row of rest) {
        const r = applyMatchCommand(state, JSON.parse(row.command) as MatchCommand, { inPlace: true });
        if (!r.ok) throw new Error(`game ${gameId} failed to reload: ${r.error}`);
      }
    } else {
      state = replayMatch({ seed: g.seed }, this.commands(gameId));
    }
    this.live.set(gameId, state);
    return state;
  }

  commands(gameId: string): MatchCommand[] {
    return (
      this.db.prepare('SELECT command FROM commands WHERE game_id = ? ORDER BY version').all(gameId) as {
        command: string;
      }[]
    ).map((r) => JSON.parse(r.command) as MatchCommand);
  }

  /**
   * The replay, only once a game is over (the start state predicts the demons): the opening
   * snapshot, every command and the players' names.
   */
  replay(gameId: string): (MatchReplay & { seed: string }) | null {
    const g = this.game(gameId);
    if (!g || g.status !== 'ended') return null;
    const snap = this.db
      .prepare('SELECT state FROM snapshots WHERE game_id = ? AND version = 0')
      .get(gameId) as { state: string } | undefined;
    const start = snap ? (JSON.parse(snap.state) as MatchState) : newMatch({ seed: g.seed });
    const names = Object.fromEntries(
      (this.summary(gameId, null)?.seats ?? []).map((x) => [x.seat, x.name ?? x.seat]),
    );
    return { v: 1, seed: g.seed, start, commands: this.commands(gameId), names, at: g.updated_at };
  }

  /** Validate and apply a player's command: seat, turn, version, then the engine's own rules. */
  apply(gameId: string, player: Player, expectedVersion: number, cmd: MatchCommand): ApplyOutcome {
    const state = this.load(gameId);
    const g = this.game(gameId);
    if (!state || !g) return { ok: false, error: 'no such game', version: 0 };
    const seat = this.seatOf(gameId, player.id);
    if (!seat) return { ok: false, error: 'you are not in this game', version: state.version };
    // Resigning works at any time, even out of turn or before anyone joins, and always for
    // the seat of whoever sent it.
    if (cmd.type === 'resign')
      return this.commit(gameId, player.id, seat, state, { type: 'resign', player: seat });
    if (g.status === 'waiting')
      return { ok: false, error: 'waiting for an opponent to join', version: state.version };
    if (activePlayer(state) !== seat)
      return { ok: false, error: "it's not your turn", version: state.version };
    if (expectedVersion !== state.version)
      return { ok: false, error: 'out of date, resyncing', version: state.version };
    return this.commit(gameId, player.id, seat, state, cmd);
  }

  /** The computer plays a command for its seat (no version check: it always plays the latest). */
  applyAs(gameId: string, seat: string, cmd: MatchCommand): ApplyOutcome {
    const state = this.load(gameId);
    const g = this.game(gameId);
    const who = this.seats(gameId).find((x) => x.seat === seat)?.player_id;
    if (!state || !g || !who) return { ok: false, error: 'no such game', version: 0 };
    if (g.status !== 'playing' || activePlayer(state) !== seat)
      return { ok: false, error: "it's not the computer's turn", version: state.version };
    return this.commit(gameId, who, seat, state, cmd);
  }

  private commit(
    gameId: string,
    playerId: string,
    seat: string,
    state: MatchState,
    cmd: MatchCommand,
  ): ApplyOutcome {
    const r = applyMatchCommand(state, cmd);
    if (!r.ok) return { ok: false, error: r.error, version: state.version };
    const next = r.state;
    const now = Date.now();
    this.tx(() => {
      this.db
        .prepare(
          'INSERT INTO commands (game_id, version, player_id, command, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(gameId, next.version, playerId, JSON.stringify(cmd), now);
      this.db
        .prepare('UPDATE games SET current_version = ?, updated_at = ?, status = ? WHERE id = ?')
        .run(next.version, now, next.status === 'ended' ? 'ended' : 'playing', gameId);
      if (cmd.type === 'endTurn' || next.version % this.snapshotEvery === 0 || next.status === 'ended') {
        this.db
          .prepare('INSERT OR REPLACE INTO snapshots (game_id, version, state) VALUES (?, ?, ?)')
          .run(gameId, next.version, JSON.stringify(next));
      }
    });
    this.live.set(gameId, next);
    return { ok: true, state: next, owEvents: r.owEvents, hellEvents: r.hellEvents, seat };
  }

  summary(gameId: string, viewer: Player | null): GameSummary | null {
    const g = this.game(gameId);
    const state = this.load(gameId);
    if (!g || !state) return null;
    const seats = this.seats(gameId);
    const yourSeat = viewer ? (seats.find((s) => s.player_id === viewer.id)?.seat ?? null) : null;
    const open = seats.find((s) => !s.player_id);
    return {
      gameId,
      status: g.status as GameSummary['status'],
      seats: seats.map((s) => ({ seat: s.seat, name: s.name })),
      yourSeat,
      yourTurn: g.status === 'playing' && yourSeat !== null && activePlayer(state) === yourSeat,
      // An open seat's faction is the joiner's to pick: nobody sees a placeholder.
      factions: Object.fromEntries(
        Object.entries(state.ow.factions).filter(
          ([seat]) => !open || seats.some((s) => s.seat === seat && s.player_id),
        ),
      ),
      turn: state.ow.turn,
      winner: state.winner,
      // Only seated players get the invite link to pass on.
      invite: yourSeat && open ? open.invite_code : null,
      updatedAt: g.updated_at,
    };
  }

  gamesFor(player: Player): GameSummary[] {
    const rows = this.db
      .prepare(
        'SELECT g.id FROM games g JOIN seats s ON s.game_id = g.id WHERE s.player_id = ? ORDER BY g.updated_at DESC LIMIT 50',
      )
      .all(player.id) as { id: string }[];
    return rows.map((r) => this.summary(r.id, player)).filter((x): x is GameSummary => x !== null);
  }
}

/**
 * A view with the open seats taken out: no faction, units, buildings or mana for a seat nobody has
 * joined yet. Its army is a placeholder until the joiner picks a faction, and it would give the
 * pick away if they kept the default.
 */
export function hideOpenSeats(view: MatchState, open: string[]): MatchState {
  if (open.length === 0) return view;
  const keep = <T extends { owner: string }>(r: Record<string, T>) =>
    Object.fromEntries(Object.entries(r).filter(([, x]) => !open.includes(x.owner)));
  return {
    ...view,
    ow: {
      ...view.ow,
      factions: Object.fromEntries(Object.entries(view.ow.factions).filter(([p]) => !open.includes(p))),
      units: keep(view.ow.units),
      buildings: keep(view.ow.buildings),
      mana: Object.fromEntries(Object.entries(view.ow.mana).map(([p, m]) => [p, open.includes(p) ? 0 : m])),
    },
    hell: { ...view.hell, units: keep(view.hell.units) },
  };
}
