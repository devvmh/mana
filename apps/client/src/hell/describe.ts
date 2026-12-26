import type { HellEvent, HellState } from '@mana/engine';

const unitName = (s: HellState, id: string) => {
  const u = s.units[id];
  if (!u) return 'unit';
  const kind = u.kind === 'warden' ? 'Warden' : 'Delver';
  // Two-player matches name the owner too.
  return s.playerOrder.length > 1 ? `${u.owner === 'p2' ? 'Red' : 'Blue'} ${kind}` : kind;
};

/** One readable log line per event (null for events not worth logging). `before` is the state the command ran on. */
export function describeEvent(e: HellEvent, before: HellState, after: HellState): string | null {
  switch (e.t) {
    case 'spawned':
      return `${e.kind === 'warden' ? 'Warden' : 'Delver'} spawned.`;
    case 'harvested':
      return `<b class="gold">+${e.amount}</b> mana harvested.`;
    case 'attacked':
      return `${unitName(before, e.attackerId)} hit ${before.units[e.targetId] ? unitName(before, e.targetId) : 'it'} for ${e.damage}${e.killed ? ' and destroyed it' : ''}. Heat rises.`;
    case 'gateMoved':
      return `The Gate-Shade drifts to a new hex.`;
    case 'resupplied':
      return `<b class="good">Supplies arrive: +${e.amount} Food.</b>`;
    case 'cleansed':
      return `<b class="good">A Husk is cleansed</b>: the well runs clean again.`;
    case 'offering':
      return `<b class="red">A Warden makes an Offering</b>: +${e.heat} Heat. The demons will come.`;
    case 'larvaHatched':
      return `<b class="sin">A Larva hatched</b> from an over-harvested well.`;
    case 'demonPhase':
      return `<span class="muted">— Demon phase ${e.index} —</span>`;
    case 'devoured':
      return `<b class="red">${unitName(before, e.unitId)} devoured.</b>`;
    case 'corrupted':
      return `<b class="sin">${unitName(before, e.unitId)} corrupted into a Husk</b> on its well.`;
    case 'larvaDevoured':
      return `<b class="sin">A demon devours a Larva.</b>`;
    case 'larvaAttacked':
      return `Larva bit a ${unitName(before, e.unitId)} for ${e.damage}${e.killed ? ', <b class="red">killing it</b>' : ''}.`;
    case 'gateBattered':
      return `<b class="red">Gate battered</b>: ${e.seal} seal left.`;
    case 'gateOverrun':
      return `<b class="red">Gate overrun!</b> <b class="gold">+${e.burst}</b> mana from the breach. It reopens in ${after.tuning.gate.reopenTurns} turns.`;
    case 'demonPulled':
      return `<b class="red">Pact of Embers:</b> a demon is dragged up out of Hell.`;
    case 'gateReopened':
      return 'Your gate has reformed.';
    case 'riftCrack':
      return `<b class="sin">A rift cracks open at the edge.</b> A wanderer is coming.`;
    case 'wandererArrived':
      return `<b class="sin">A wanderer tears into Hell.</b>`;
    case 'wandererLeft':
      return 'The wanderer leaves Hell.';
    case 'turnStarted':
      return `<b>Turn ${e.turn}</b>`;
    case 'gameEnded':
      return `<b>Game over.</b> Score ${e.score}.`;
    default:
      return null;
  }
}
