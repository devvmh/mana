import {
  applyHellCommand,
  attackTargets,
  canAct,
  canSpawn,
  gateMoves,
  type Danger,
  type HellCommand,
  type HellState,
  type HellUnit,
  hexDistance,
  hexKey,
  huskAt,
  legalCommands,
  nextFloat,
  nextInt,
  playerUnits,
  reachableForUnit,
  type RngState,
  spawnHexes,
  unitAt,
  unitDanger,
  wellAt,
  type Hex,
} from '@mana/engine';

/**
 * A bot picks the active player's next command. The runner calls it repeatedly until it
 * returns endTurn (or a safety limit is hit). Bots may keep per-game memory, so make one per game.
 */
export interface HellBot {
  readonly name: string;
  nextCommand(state: HellState, rng: RngState): HellCommand;
}

/** Uniformly random legal commands, ending the turn ~1 time in 6. For fuzzing and baselines. */
export function randomBot(): HellBot {
  return {
    name: 'random',
    nextCommand(state, rng) {
      const cmds = legalCommands(state);
      if (cmds.length === 1 || nextFloat(rng) < 1 / 6) return { type: 'endTurn' };
      return cmds[nextInt(rng, cmds.length - 1)] ?? { type: 'endTurn' };
    },
  };
}

const DANGER_PENALTY: Record<Danger, number> = { red: 100, orange: 1.5, safe: 0 };

/**
 * One-ply heuristics: harvest the best well it can reach without being caught next phase,
 * clear husks and larvae with wardens, and keep spawning delvers while there are free wells.
 */
export function greedyBot(opts: { orangePenalty?: number } = {}): HellBot {
  const penalty = { ...DANGER_PENALTY, orange: opts.orangePenalty ?? DANGER_PENALTY.orange };
  let doneTurn = -1;
  let done = new Set<string>();

  const freeWellValue = (s: HellState, h: Hex) => {
    const w = wellAt(s, h);
    return w && !huskAt(s, h) ? w.yield : 0;
  };

  /** Value of `unit` standing at `h` after the move: well yield minus the danger it would be in. */
  const scoreSpot = (s: HellState, unit: HellUnit, cmd: HellCommand | null) => {
    const after = cmd ? applyHellCommand(s, cmd) : { ok: true as const, state: s };
    if (!after.ok) return -Infinity;
    const u = after.state.units[unit.id];
    if (!u) return -Infinity;
    const danger = unitDanger(after.state, u.id);
    if (unit.kind === 'delver') return freeWellValue(after.state, u.hex) * 1.0 - penalty[danger] * 2;
    // Wardens: get next to husks/larvae, stay out of reach.
    const targets = [...Object.values(after.state.husks), ...Object.values(after.state.larvae)];
    const dist = Math.min(99, ...targets.map((t) => hexDistance(t.hex, u.hex)));
    return -dist * 0.5 - penalty[danger] * 2;
  };

  return {
    name: 'greedy',
    nextCommand(s) {
      if (doneTurn !== s.turn) {
        doneTurn = s.turn;
        done = new Set();
      }
      const me = s.activePlayer;
      const units = playerUnits(s, me).filter((u) => canAct(s, u) && !done.has(u.id));

      for (const u of units) {
        const targets = attackTargets(s, u).sort((a, b) => a.hp - b.hp);
        const t = targets.find((x) => s.larvae[x.id]) ?? targets[0];
        if (t) return { type: 'attack', unitId: u.id, targetId: t.id };
      }

      for (const u of units) {
        done.add(u.id);
        const here = scoreSpot(s, u, null);
        let best: HellCommand | null = null;
        let bestScore = here;
        for (const path of reachableForUnit(s, u).values()) {
          const to = path[path.length - 1];
          if (!to) continue;
          const cmd: HellCommand = { type: 'move', unitId: u.id, to };
          const score = scoreSpot(s, u, cmd) - path.length * 0.01;
          if (score > bestScore) {
            best = cmd;
            bestScore = score;
          }
        }
        if (best) return best;
      }

      // Gate-Shades (Thornwild) walk toward richer ground: more free well yield close by, clear of demons.
      for (const g of s.gates) {
        if (g.owner !== me || done.has(g.id)) continue;
        const moves = gateMoves(s, g);
        if (moves.length === 0) continue;
        done.add(g.id);
        const gateScore = (h: Hex) => {
          if (s.demons.some((d) => hexDistance(d.hex, h) <= 2)) return -100;
          return Object.values(s.map.wells)
            .filter((w) => !huskAt(s, w.hex))
            .reduce((t, w) => {
              const d = hexDistance(w.hex, h);
              return d <= 4 ? t + w.yield / (1 + d) : t;
            }, 0);
        };
        const here = gateScore(g.hex);
        const best = moves.map((h) => ({ h, v: gateScore(h) })).sort((a, b) => b.v - a.v)[0];
        if (best && best.v > here + 0.05) return { type: 'moveGate', gateId: g.id, to: best.h };
      }

      const p = s.players[me];
      // Economy first: a Warden only once a Delver is harvesting (else Wardens that keep dying
      // to Larvae starve the player forever).
      const mine = playerUnits(s, me);
      const wardens = mine.filter((u) => u.kind === 'warden').length;
      // Larvae camped at our gate kill every Delver we spawn: clear them first (2 Wardens kill one).
      const myGates = s.gates.filter((g) => g.owner === me);
      const camped = Object.values(s.larvae).some((l) => myGates.some((g) => hexDistance(g.hex, l.hex) <= 4));
      const needWarden =
        (camped && wardens < 2) ||
        (Object.keys(s.husks).length + Object.keys(s.larvae).length > 0 &&
          mine.some((u) => u.kind === 'delver') &&
          wardens === 0);
      const kind = needWarden ? 'warden' : 'delver';
      const claimed = new Set(playerUnits(s, me).map((u) => hexKey(u.hex)));
      const freeWells = Object.values(s.map.wells).filter(
        (w) => !claimed.has(hexKey(w.hex)) && !huskAt(s, w.hex) && !unitAt(s, w.hex),
      );
      if (p && canSpawn(s, kind) && (kind === 'warden' || freeWells.length > 0)) {
        const nearest = (h: Hex) => Math.min(99, ...freeWells.map((w) => hexDistance(w.hex, h)));
        // Never spawn into a demon's jaws: a fresh unit can't act until next turn.
        const safe = spawnHexes(s).filter((h) => !s.demons.some((d) => hexDistance(d.hex, h) <= 2));
        const spot = safe.sort((a, b) => nearest(a) - nearest(b))[0];
        if (spot) return { type: 'spawn', kind, hex: spot };
      }
      return { type: 'endTurn' };
    },
  };
}

export const BOTS: Record<string, () => HellBot> = {
  random: randomBot,
  greedy: () => greedyBot(),
  bold: () => ({ ...greedyBot({ orangePenalty: 0 }), name: 'bold' }),
};
export * from './match.ts';
