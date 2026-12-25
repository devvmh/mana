import type { GameSummary } from '@mana/shared';
import { createGame, ensureIdentity, gameLink, listGames, loadIdentity } from './online.ts';
import { $, toast } from './ui.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function describe(g: GameSummary): string {
  const opp = g.seats.find((s) => s.seat !== g.yourSeat)?.name;
  const vs = opp ? `vs ${esc(opp)}` : '<span class="muted">waiting for an opponent</span>';
  let state: string;
  if (g.status === 'ended') state = g.winner === g.yourSeat ? 'You won' : 'You lost';
  else if (g.status === 'waiting') state = 'Share the invite';
  else state = g.yourTurn ? '<span class="your-turn">Your turn</span>' : 'Their turn';
  return `<li><a href="${gameLink(g.gameId)}">${vs}</a><span>turn ${g.turn} · ${state}</span></li>`;
}

/** The online part of the menu: your name, a new match button, and your games. */
export async function initMenu(): Promise<void> {
  const nameInput = $<HTMLInputElement>('online-name');
  const existing = loadIdentity();
  nameInput.value = existing?.name ?? '';
  nameInput.placeholder = 'Guest';

  const refresh = async () => {
    const id = loadIdentity();
    if (!id) return;
    try {
      const games = await listGames(id);
      $('my-games').innerHTML = games.map(describe).join('');
    } catch {
      /* server unreachable: the list just stays empty */
    }
  };

  $('online-new').addEventListener('click', async () => {
    try {
      const id = await ensureIdentity(nameInput.value.trim() || undefined);
      const g = await createGame(id);
      location.href = gameLink(g.gameId);
    } catch (err) {
      toast(`Couldn't create a game: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  nameInput.addEventListener('change', async () => {
    if (!nameInput.value.trim()) return;
    await ensureIdentity(nameInput.value.trim()).catch(() => undefined);
  });
  await refresh();
}
