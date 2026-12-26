import { applyMatchCommand, type MatchCommand, type MatchState } from './index.ts';

/**
 * A recorded match: where it started and every command, in order. The rules are deterministic
 * (all randomness lives in the state), so this is enough to watch the whole game again.
 */
export type MatchReplay = {
  v: 1;
  start: MatchState;
  commands: MatchCommand[];
  /** Display names per seat, if known (online games). */
  names?: Record<string, string>;
  /** A label: "Skyhold vs Cinder Throne, seed 4" and the like. */
  title?: string;
  /** When it was recorded (ms since 1970). */
  at?: number;
};

/** A replay from untrusted JSON (a file, the server), or null if it isn't one. */
export function parseReplay(x: unknown): MatchReplay | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Partial<MatchReplay>;
  if (r.v !== 1 || !Array.isArray(r.commands) || !r.start || typeof r.start !== 'object') return null;
  const s = r.start;
  if (!s.ow || !s.hell || typeof s.phase !== 'string') return null;
  return r as MatchReplay;
}

const CHECKPOINT_EVERY = 40;

/** States are plain JSON, so this is a full deep copy. */
const clone = (s: MatchState): MatchState => JSON.parse(JSON.stringify(s)) as MatchState;

/** The state after any number of a replay's commands, kept quick to jump about with checkpoints. */
export class ReplayCursor {
  private readonly checkpoints = new Map<number, MatchState>();
  /** Command indices where a player's turn starts (after each end of turn), from 0. */
  readonly turnStarts: number[];

  readonly replay: MatchReplay;

  constructor(replay: MatchReplay) {
    this.replay = replay;
    this.checkpoints.set(0, clone(replay.start));
    this.turnStarts = [0];
    replay.commands.forEach((c, i) => {
      if (c.type === 'endTurn' && i + 1 < replay.commands.length) this.turnStarts.push(i + 1);
    });
  }

  get length(): number {
    return this.replay.commands.length;
  }

  /** A fresh copy of the state after the first `n` commands. Throws if the log doesn't replay. */
  at(n: number): MatchState {
    const target = Math.max(0, Math.min(this.length, Math.floor(n)));
    let from = 0;
    for (const k of this.checkpoints.keys()) if (k <= target && k > from) from = k;
    const s = clone(this.checkpoints.get(from)!);
    for (let i = from; i < target; i++) {
      const r = applyMatchCommand(s, this.replay.commands[i]!, { inPlace: true });
      if (!r.ok) throw new Error(`replay failed at command ${i}: ${r.error}`);
      if ((i + 1) % CHECKPOINT_EVERY === 0 && !this.checkpoints.has(i + 1))
        this.checkpoints.set(i + 1, clone(s));
    }
    return s;
  }
}
