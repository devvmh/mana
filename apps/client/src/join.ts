import { FACTIONS, PLAYABLE_FACTIONS } from '@mana/engine';
import type { GameSummary } from '@mana/shared';
import { $ } from './ui.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Opening an invite link: pick a name and a faction, then join. */
export function askToJoin(game: GameSummary, name: string): Promise<{ name: string; faction: string }> {
  const host = game.seats.find((s) => s.name)?.name ?? 'Someone';
  const hostFaction = FACTIONS[game.factions[game.seats.find((s) => s.name)?.seat ?? ''] ?? '']?.name;
  $('join-who').textContent =
    `${host} invited you${hostFaction ? `. They play the ${hostFaction}` : ''}. Pick your side:`;
  const nameInput = $<HTMLInputElement>('join-name');
  nameInput.value = name;
  $('join-factions').innerHTML = PLAYABLE_FACTIONS.map(
    (f) =>
      `<button type="button" data-faction="${f}"><b>${esc(FACTIONS[f]!.name)}</b><span>${esc(FACTIONS[f]!.blurb)}</span></button>`,
  ).join('');
  $('join-dialog').hidden = false;
  return new Promise((resolve) => {
    $('join-factions').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (!btn?.dataset.faction) return;
      $('join-dialog').hidden = true;
      resolve({ name: nameInput.value.trim(), faction: btn.dataset.faction });
    });
  });
}
