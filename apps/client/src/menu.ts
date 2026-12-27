import { type AiLevel, PLAY_BOTS, playBot } from '@mana/shared';
import { BATTLE_MAPS, FACTIONS, OW_MAPS, PLAYABLE_FACTIONS } from '@mana/engine';
import type { GameSummary } from '@mana/shared';
import { createGame, ensureIdentity, gameLink, listGames, loadIdentity } from './online.ts';
import { $, toast } from './ui.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function describe(g: GameSummary): string {
  const opp = g.seats.find((s) => s.seat !== g.yourSeat)?.name;
  const theirSeat = g.seats.find((s) => s.seat !== g.yourSeat)?.seat ?? '';
  const theirFaction = FACTIONS[g.factions[theirSeat] ?? '']?.name;
  const vs = opp
    ? `vs ${esc(opp)}${theirFaction ? ` <span class="muted">(${esc(theirFaction)})</span>` : ''}`
    : '<span class="muted">waiting for an opponent</span>';
  let state: string;
  if (g.status === 'ended') state = g.winner === g.yourSeat ? 'You won' : 'You lost';
  else if (g.status === 'waiting') state = 'Share the invite';
  else state = g.yourTurn ? '<span class="your-turn">Your turn</span>' : 'Their turn';
  return `<li><a href="${gameLink(g.gameId)}">${vs}</a><span>turn ${g.turn} · ${state}</span></li>`;
}

const FACTION_KEY = 'mana.faction';
const remembered = (): string => {
  try {
    return localStorage.getItem(FACTION_KEY) ?? PLAYABLE_FACTIONS[0];
  } catch {
    return PLAYABLE_FACTIONS[0];
  }
};
const remember = (f: string) => {
  try {
    localStorage.setItem(FACTION_KEY, f);
  } catch {
    /* ignore */
  }
};

export function fillFactionSelect(el: HTMLSelectElement, value: string) {
  el.innerHTML = PLAYABLE_FACTIONS.map((f) => `<option value="${f}">${esc(FACTIONS[f]!.name)}</option>`).join(
    '',
  );
  el.value = value;
}

/** What each kind of game is, under the Game picker. */
const KIND_HELP: Record<string, string> = {
  full: 'Gather mana in Hell, then build, train and fight in the Overworld. Kill the enemy Sovereign to win.',
  battle: 'Just the battle: each side gets its Sovereign and a ready-made army. No Hell, no building.',
  hell: 'Solo practice in Hell: harvest as much mana as you can in 15 turns without being eaten.',
};

/**
 * The menu's New game form, top to bottom: the kind of game, your faction, then who you play
 * (a computer opponent, a friend on this device, or a friend online), their faction and the map.
 * Below it, your online games.
 */
export async function initMenu(): Promise<void> {
  const kind = $<HTMLSelectElement>('game-kind');
  const mine = $<HTMLSelectElement>('your-faction');
  const opp = $<HTMLSelectElement>('opponent');
  const theirs = $<HTMLSelectElement>('their-faction');
  const map = $<HTMLSelectElement>('game-map');
  const nameInput = $<HTMLInputElement>('online-name');
  const playOnline = $<HTMLInputElement>('play-online');
  fillFactionSelect(mine, remembered());
  $('opp-bots').innerHTML = PLAY_BOTS.map(
    (b) => `<option value="${b.id}">${esc(b.id === 'normal' ? 'Computer, Normal' : b.label)}</option>`,
  ).join('');
  opp.value = 'normal';
  map.innerHTML = Object.values(OW_MAPS)
    .map((m) => `<option value="${m.id}">${esc(m.name)}</option>`)
    .join('');
  const existing = loadIdentity();
  nameInput.value = existing?.name ?? '';
  nameInput.placeholder = 'Guest';

  /** Their faction defaults to a different one from yours; a faction bot always plays its own. */
  const fitTheirs = () => {
    const locked = playBot(opp.value)?.faction;
    const keep = theirs.value && theirs.value !== mine.value ? theirs.value : undefined;
    fillFactionSelect(
      theirs,
      locked ?? keep ?? PLAYABLE_FACTIONS.find((f) => f !== mine.value) ?? mine.value,
    );
    theirs.disabled = !!locked;
  };
  const show = (cls: string, on: boolean) => {
    for (const el of document.querySelectorAll<HTMLElement>(`#menu-new .${cls}`)) el.hidden = !on;
  };
  const refit = () => {
    const k = kind.value;
    $('game-kind-help').textContent = KIND_HELP[k] ?? '';
    $('faction-blurb').textContent = FACTIONS[mine.value]?.blurb ?? '';
    show('needs-faction', k !== 'hell');
    show('needs-opponent', k !== 'hell');
    // Online, the friend picks their own faction when they join.
    show('needs-their-faction', k !== 'hell' && opp.value !== 'online');
    const bot = !!playBot(opp.value);
    show('needs-bot', k !== 'hell' && bot);
    show('needs-online', k !== 'hell' && (opp.value === 'online' || (bot && playOnline.checked)));
    // A skirmish has no boats to build, so maps whose armies can't reach each other are left out.
    for (const o of map.options) o.disabled = k === 'battle' && !BATTLE_MAPS.includes(o.value);
    if (map.selectedOptions[0]?.disabled) map.value = BATTLE_MAPS[0]!;
    fitTheirs();
  };
  kind.addEventListener('change', refit);
  opp.addEventListener('change', refit);
  playOnline.addEventListener('change', refit);
  mine.addEventListener('change', () => {
    remember(mine.value);
    refit();
  });
  refit();

  $('game-start').addEventListener('click', async () => {
    const base = import.meta.env.BASE_URL;
    const k = kind.value;
    if (k === 'hell') {
      location.href = `${base}?mode=hell`;
      return;
    }
    const battle = k === 'battle';
    const bot = playBot(opp.value);
    if (opp.value === 'online' || (bot && playOnline.checked)) {
      try {
        const id = await ensureIdentity(nameInput.value.trim() || undefined);
        const g = await createGame(id, {
          faction: mine.value,
          map: map.value,
          battle,
          ...(bot ? { vsAi: bot.id as AiLevel, aiFaction: theirs.value } : {}),
        });
        location.href = gameLink(g.gameId);
      } catch (err) {
        toast(`Couldn't create a game: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    const ai = opp.value === 'hotseat' ? '' : `&ai=p2&level=${opp.value}`;
    location.href = `${base}?mode=match&f1=${mine.value}&f2=${theirs.value}&map=${map.value}${ai}${battle ? '&battle=1' : ''}`;
  });
  nameInput.addEventListener('change', async () => {
    if (!nameInput.value.trim()) return;
    await ensureIdentity(nameInput.value.trim()).catch(() => undefined);
  });

  const refresh = async () => {
    const id = loadIdentity();
    if (!id) return;
    try {
      const games = await listGames(id);
      // Games still going on top; finished ones (won, lost or resigned) folded away below.
      const done = games.filter((g) => g.status === 'ended');
      $('my-games').innerHTML = games
        .filter((g) => g.status !== 'ended')
        .map(describe)
        .join('');
      $('my-finished-games').innerHTML = done.map(describe).join('');
      $('my-finished-count').textContent = String(done.length);
      $('my-finished').hidden = done.length === 0;
      $('online').hidden = games.length === 0;
    } catch {
      /* server unreachable: the list just stays empty */
    }
  };
  $('online').hidden = true;
  await refresh();
}
