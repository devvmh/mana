import {
  activePlayer,
  attackableTargets,
  buildingDef,
  canTrain,
  CELL,
  dist,
  BUILDING_DEFS,
  DAMAGE_TABLE,
  factionOf,
  UNIT_DEFS,
  type MatchCommand,
  type MatchState,
  type OwCommand,
  type OwState,
  type OwUnit,
  planBuild,
  planMove,
  previewAttack,
  type RngState,
  unitCostField,
  unitDef,
  type Vec,
} from '@mana/engine';
import { greedyBot, type HellBot } from './index.ts';

type OwAction = Exclude<OwCommand, { type: 'endTurn' }>;

/** Plays one seat of a full match. Make one per player per game (bots keep memory). */
export interface MatchBot {
  readonly name: string;
  nextCommand(state: MatchState, rng: RngState): MatchCommand;
}

export type MatchBotOptions = {
  /** Combat units to gather before marching on the enemy. */
  attackAt?: number;
  /** Granaries to build before teching further. */
  granaries?: number;
  /** Whether to anchor a rift for a second Hellgate. */
  anchor?: boolean;
};

const OW_ORDER = ['riftStone', 'barracks', 'granary', 'riftAnchor', 'aerie'] as const;

/**
 * Greedy heuristics, one command at a time:
 *  - Overworld: build (rift stone → barracks → granary → anchor → aerie), train the best unit each
 *    building can afford, gather an army, then push for the enemy Sovereign. Attack whatever gives
 *    the best trade in range.
 *  - Hell: the greedy Hell bot.
 */
export function greedyMatchBot(opts: MatchBotOptions = {}): MatchBot {
  const attackAt = opts.attackAt ?? 6;
  const wantGranaries = opts.granaries ?? 1;
  const wantAnchor = opts.anchor ?? true;
  const hell: HellBot = greedyBot();
  let doneKey = '';
  let done = new Set<string>();

  /** Roles of the buildings a player owns, so the plan works for every faction. */
  const ownedDefs = (s: OwState, me: string) =>
    Object.values(s.buildings)
      .filter((b) => b.owner === me)
      .map((b) => buildingDef(b).role as string);

  /** This faction's building for a role. */
  const forRole = (s: OwState, me: string, role: string): string | null =>
    Object.values(factionOf(s.factions?.[me]).buildings).find((b) => b.role === role)?.id ?? null;

  /** Which building (def id) a builder should go for next, if any. */
  function nextBuild(s: OwState, me: string): string | null {
    const role = nextRole(s, me);
    return role ? forRole(s, me, role) : null;
  }

  function nextRole(s: OwState, me: string): string | null {
    const have = ownedDefs(s, me);
    const count = (id: string) => have.filter((d) => d === id).length;
    for (const id of OW_ORDER) {
      if (id === 'granary' && count('granary') >= wantGranaries) continue;
      if (id === 'riftAnchor' && (!wantAnchor || count('riftAnchor') > 0 || count('riftStone') === 0))
        continue;
      if (id === 'riftStone' && count('riftStone') + count('riftAnchor') >= 2) continue;
      if (id === 'riftStone' && count('riftStone') + count('riftAnchor') >= 1 && count('barracks') === 0)
        continue;
      if ((id === 'barracks' || id === 'aerie') && count(id) > 0) continue;
      return id;
    }
    return null;
  }

  /** Best reachable point for a unit toward a goal: the nav cell within budget closest to it. */
  function stepToward(s: OwState, u: OwUnit, goal: Vec, keepAway = 0): OwAction | null {
    const field = unitCostField(s, u);
    const cands: { p: Vec; d: number }[] = [];
    for (let i = 0; i < field.cost.length; i++) {
      const c = field.cost[i]!;
      if (!(c <= u.movesLeft - 2)) continue;
      const p = { x: ((i % field.cols) + 0.5) * CELL, y: (Math.floor(i / field.cols) + 0.5) * CELL };
      cands.push({ p, d: Math.abs(dist(p, goal) - keepAway) });
    }
    cands.sort((a, b) => a.d - b.d);
    const here = Math.abs(dist(u.pos, goal) - keepAway);
    for (const c of cands.slice(0, 8)) {
      if (c.d >= here - 5) break;
      if (planMove(s, u, c.p, field)) return { type: 'move', unitId: u.id, to: c.p };
    }
    return null;
  }

  function builderCommand(s: OwState, me: string, u: OwUnit): OwAction | null {
    const want = nextBuild(s, me);
    if (!want) return null;
    const d = BUILDING_DEFS[want]!;
    if ((s.mana[me] ?? 0) < d.cost) return null;
    let goal: Vec | null;
    if (d.upgradeOf) {
      const base = Object.values(s.buildings).find(
        (b) => b.owner === me && b.defId === d.upgradeOf && b.remaining === 0,
      );
      goal = base?.pos ?? null;
    } else if (d.onRift) {
      const taken = Object.values(s.buildings).map((b) => b.pos);
      const free = s.map.rifts.filter((r) => taken.every((t) => dist(t, r) > 1));
      goal = free.sort((a, b) => dist(a, u.pos) - dist(b, u.pos))[0] ?? null;
    } else {
      const hall = Object.values(s.buildings).find((b) => b.owner === me && buildingDef(b).role === 'hall');
      const base = hall?.pos ?? u.pos;
      // Try a ring of sites around the hall, nearest the builder first.
      const sites: Vec[] = [];
      for (let ring = 90; ring <= 210; ring += 60) {
        for (let k = 0; k < 12; k++)
          sites.push({
            x: base.x + ring * Math.cos((k * Math.PI) / 6),
            y: base.y + ring * Math.sin((k * Math.PI) / 6),
          });
      }
      sites.sort((a, b) => dist(a, u.pos) - dist(b, u.pos));
      for (const p of sites)
        if (planBuild(s, u.id, want, p).ok) return { type: 'build', unitId: u.id, defId: want, pos: p };
      goal = sites[0] ?? null;
    }
    if (!goal) return null;
    if (planBuild(s, u.id, want, goal).ok) return { type: 'build', unitId: u.id, defId: want, pos: goal };
    return u.movesLeft > 0 ? stepToward(s, u, goal, d.radius + unitDef(u).radius + 10) : null;
  }

  function trainCommand(s: OwState, me: string): OwAction | null {
    const units = Object.values(s.units).filter((u) => u.owner === me);
    // Counter-buy: weigh each option by how well it hurts the enemy's current army, per mana.
    const enemies = Object.values(s.units).filter((u) => u.owner !== me);
    const armorMix = enemies.reduce<Record<string, number>>((m, u) => {
      const a = unitDef(u).armor;
      m[a] = (m[a] ?? 0) + 1;
      return m;
    }, {});
    const total = Math.max(1, enemies.length);
    const value = (id: string) => {
      const d = UNIT_DEFS[id];
      if (!d) return -Infinity;
      if (d.builder) return 1000;
      const vsArmy = Object.entries(armorMix).reduce(
        (t, [armor, n]) =>
          t + (DAMAGE_TABLE[d.attackType][armor as keyof (typeof DAMAGE_TABLE)['melee']] * n) / total,
        0,
      );
      // Prefer strong units (cost) that can actually hurt what the enemy fields.
      return d.cost * (0.25 + vsArmy);
    };
    const builders = units.filter((u) => unitDef(u).builder).length;
    // Save for the next building when an idle builder is waiting on it.
    const want = nextBuild(s, me);
    const reserve = want && builders > 0 ? (BUILDING_DEFS[want]?.cost ?? 0) : 0;
    for (const b of Object.values(s.buildings)) {
      if (b.owner !== me || b.remaining > 0 || b.trainedThisTurn) continue;
      const options = buildingDef(b)
        .trains.filter((id) => (UNIT_DEFS[id]?.builder ? builders === 0 : true))
        .sort((a, c) => value(c) - value(a));
      for (const id of options) {
        const cost = UNIT_DEFS[id]?.cost ?? 0;
        if (!UNIT_DEFS[id]?.builder && (s.mana[me] ?? 0) - cost < reserve) continue;
        if (!canTrain(s, b.id, id)) return { type: 'train', buildingId: b.id, defId: id };
      }
    }
    return null;
  }

  function armyCommand(s: OwState, me: string, u: OwUnit, army: OwUnit[]): OwAction | null {
    const d = unitDef(u);
    // Attack: prefer kills, then the most damage for the least retaliation.
    const targets = attackableTargets(s, u)
      .map((t) => ({ t, p: previewAttack(s, u, t.id)! }))
      .filter(({ p }) => !p.attackerDies || p.kills)
      .sort((a, b) => {
        const score = (x: typeof a) =>
          (x.p.kills ? 50 : 0) +
          x.p.damage -
          x.p.retaliation * 1.5 +
          (s.units[x.t.id] && unitDef(s.units[x.t.id]!).sovereign ? 30 : 0);
        return score(b) - score(a);
      });
    if (targets[0]) return { type: 'attack', unitId: u.id, targetId: targets[0].t.id };
    if (u.movesLeft <= 0 || d.sovereign || d.builder) return null;
    const enemies = Object.values(s.units).filter((o) => o.owner !== me);
    const enemySov = enemies.find((o) => unitDef(o).sovereign);
    const mySov = Object.values(s.units).find((o) => o.owner === me && unitDef(o).sovereign);
    const threats = mySov ? enemies.filter((o) => dist(o.pos, mySov.pos) < 450) : [];
    let goal: Vec | undefined;
    if (threats.length > 0) goal = threats.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0]!.pos;
    else if (army.length >= attackAt) {
      const near = enemies.filter((o) => dist(o.pos, u.pos) < d.move + d.range + 150 && !unitDef(o).air);
      goal = (near.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos))[0] ?? enemySov)?.pos;
    } else if (mySov) {
      // Muster in front of the Sovereign.
      const dir = s.map.width / 2 > mySov.pos.x ? 1 : -1;
      goal = { x: mySov.pos.x + 200 * dir, y: mySov.pos.y };
    }
    if (!goal) return null;
    const keep = d.range > 100 ? d.range * 0.8 : 0;
    return stepToward(s, u, goal, keep);
  }

  function overworldCommand(s: MatchState): MatchCommand {
    const ow = s.ow;
    const me = activePlayer(s);
    const key = `${ow.turn}:${me}`;
    if (key !== doneKey) {
      doneKey = key;
      done = new Set();
    }
    const train = trainCommand(ow, me);
    if (train) return { type: 'ow', cmd: train };
    const mine = Object.values(ow.units).filter((u) => u.owner === me && !done.has(u.id));
    const army = Object.values(ow.units).filter(
      (u) => u.owner === me && !unitDef(u).builder && !unitDef(u).sovereign,
    );
    for (const u of mine) {
      const cmd =
        unitDef(u).builder && !u.hasAttacked ? builderCommand(ow, me, u) : armyCommand(ow, me, u, army);
      // One move per unit per turn (then it may still attack), so a stuck plan can't loop forever.
      if (cmd && !(cmd.type === 'move' && done.has(`${u.id}:m`))) {
        if (cmd.type === 'move') done.add(`${u.id}:m`);
        return { type: 'ow', cmd };
      }
      done.add(u.id);
    }
    return { type: 'enterHell' };
  }

  return {
    name: 'greedy',
    nextCommand(s, rng) {
      if (s.phase === 'overworld') return overworldCommand(s);
      const cmd = hell.nextCommand(s.hell, rng);
      return cmd.type === 'endTurn' ? { type: 'endTurn' } : { type: 'hell', cmd };
    },
  };
}

export const MATCH_BOTS: Record<string, () => MatchBot> = {
  greedy: () => greedyMatchBot(),
  rush: () => ({ ...greedyMatchBot({ attackAt: 3, granaries: 0, anchor: false }), name: 'rush' }),
  turtle: () => ({ ...greedyMatchBot({ attackAt: 10, granaries: 2 }), name: 'turtle' }),
};
