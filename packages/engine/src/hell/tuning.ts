/**
 * Every Hell balance number lives here, as plain data, so the simulator can sweep them
 * and mods can override them. See docs/game-design.md §6.2–6.3.
 */
export const DEFAULT_HELL_TUNING = {
  mapRadius: 7,
  /** Demon phases after each player turn. Solo play uses 2: the second stands in for an opponent's turn. */
  demonPhasesPerTurn: 2,
  /**
   * Food: what you start with, a per-turn ration (it stops adding once you hold `cap`), and one-off
   * resupplies at the start of given turns. The solo sandbox is lean: 8 to start, 8 more on turn 10.
   */
  food: { start: 8, ration: 0, cap: 8, resupply: [{ turn: 10, amount: 8 }], perGate: { ration: 0, cap: 0 } },
  unitCapPerGate: 5,
  units: {
    delver: { food: 2, hp: 2, move: 1, attack: 0 },
    warden: { food: 3, hp: 4, move: 2, attack: 2 },
  },
  wells: { shallow: 1, middling: 2, deep: 4 },
  heat: {
    combatHex: 4,
    combatAdjacent: 1,
    bloodiedBonus: 2,
    /** Bloodied lasts until the end of the owner's next turn. */
    bloodiedTurns: 1,
    /** Hellsworn (Cinder) units draw demons this many times as hard while Bloodied. */
    hellswornBloodiedMult: 2,
    huskEmission: 1,
    decayPerPhase: 1,
  },
  /**
   * Demons have a starting position but no lair: one with nothing to chase wanders. Each phase a
   * demon either moves or strikes, never both: it only catches what is already next to it when
   * the phase begins, so a demon that walks up to you gives you a turn to get away.
   * Idle (nothing sensed) and more than `homeFrom` hexes from its start, it steps back toward it
   * with chance `homePull`. A hunt target's pull fades by `homeFade` per hex beyond `homeFrom` of
   * its start, so far prey has to smell stronger (see homeWeighted).
   */
  demon: { sense: 4, move: 1, catchesPerPhase: 1, homeFrom: 2, homePull: 0.75, homeFade: 0.35 },
  /**
   * Scent. A Delver harvesting a clean well is `yield - harvestBelow` more attractive (a deep
   * well: +3). Strong scents carry: for every point of attraction above `carryFrom`, a demon
   * notices it `carryPerPoint` hexes farther away. So a deep-well harvest (attraction 4) is
   * noticed from 10 hexes, nearly anywhere.
   * A unit that neither moved, spawned, fought nor harvested on its owner's last turn has no
   * scent of its own (Heat and blood still give it away). Sin smells a little: +1 per `sinPer` on
   * a well. A Larva smells of `larva`, and demons eat Larvae they catch.
   */
  scent: { harvestBelow: 1, carryFrom: 2, carryPerPoint: 3, sinPer: 4, larva: 2 },
  larva: { hp: 3, move: 2, attack: 2, sense: 3 },
  husk: { hp: 3 },
  sin: { threshold: 12, drainPerTurn: 1 },
  gate: { seal: 3, overrunBurst: 25, reopenTurns: 2 },
  /** Cinder's Offering: a Warden burns itself to put this much Heat on a hex within range. */
  offering: { heat: 5, range: 3 },
  /** Only one wanderer at a time; one that can't move for `fadeAfter` phases in a row leaves. */
  wanderer: { baseOdds: 0.05, oddsStep: 0.01, fadeAfter: 2 },
};

export type HellTuning = typeof DEFAULT_HELL_TUNING;

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Merge overrides onto the defaults. Unknown keys are rejected so typos in tuning files fail loudly. */
export function resolveTuning(overrides: DeepPartial<HellTuning> = {}): HellTuning {
  const merge = (base: Record<string, unknown>, over: Record<string, unknown>, path: string) => {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(over)) {
      if (!(k in base)) throw new Error(`Unknown tuning key: ${path}${k}`);
      const b = base[k];
      out[k] = isPlainObject(b) && isPlainObject(v) ? merge(b, v, `${path}${k}.`) : v;
    }
    return out;
  };
  return merge(
    DEFAULT_HELL_TUNING as unknown as Record<string, unknown>,
    overrides as Record<string, unknown>,
    '',
  ) as unknown as HellTuning;
}
