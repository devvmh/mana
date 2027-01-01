import { BUILDING_DEFS, type HellEvent, type OwEvent, type OwState, UNIT_DEFS } from '@mana/engine';
import { playAll, type Sfx } from './audio.ts';

/** The sound for an Overworld event (null for quiet bookkeeping). */
export function owSound(e: OwEvent, before: OwState): Sfx | null {
  switch (e.t) {
    case 'moved':
      return 'move';
    case 'attacked': {
      const a = before.units[e.attackerId];
      const t = a ? UNIT_DEFS[a.defId]?.attackType : undefined;
      if (e.killed) return 'death';
      return t === 'siege' ? 'siege' : t === 'magic' ? 'magic' : t === 'melee' ? 'melee' : 'ranged';
    }
    case 'splashed':
      return 'splash';
    case 'buildStarted':
      return 'build';
    case 'buildingFinished':
      return BUILDING_DEFS[e.defId]?.role === 'crust' ? null : 'built';
    case 'buildingDestroyed':
      return BUILDING_DEFS[e.defId]?.role === 'crust' ? null : 'siege';
    case 'trained':
    case 'called':
      return 'train';
    case 'healed':
      return 'heal';
    case 'converted':
    case 'riteBegun':
      return 'magic';
    case 'burned':
      return 'hit';
    case 'drowned':
      return 'death';
    case 'demonRisen':
    case 'demonFree':
      return 'demon';
    case 'demonSlain':
      return 'death';
    case 'turnStarted':
      return 'turn';
    case 'gameEnded':
      return 'win';
    case 'queueDropped':
      return 'error';
    default:
      return null;
  }
}

/** The sound for a Hell event. */
export function hellSound(e: HellEvent): Sfx | null {
  switch (e.t) {
    case 'spawned':
    case 'larvaHatched':
      return 'spawn';
    case 'harvested':
      return 'harvest';
    case 'attacked':
    case 'larvaAttacked':
      return 'melee';
    case 'devoured':
    case 'corrupted':
    case 'larvaDevoured':
    case 'wandererArrived':
    case 'demonPulled':
      return 'demon';
    case 'gateBattered':
      return 'gate';
    case 'gateOverrun':
      return 'overrun';
    case 'cleansed':
    case 'offering':
      return 'magic';
    default:
      return null;
  }
}

export const playOwEvents = (events: OwEvent[], before: OwState) =>
  playAll(events.map((e) => owSound(e, before)));
export const playHellEvents = (events: HellEvent[]) => playAll(events.map(hellSound));
