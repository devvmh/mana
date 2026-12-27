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

/** The menu: hot-seat faction picks, and online play (name, faction, new match, your games). */
export async function initMenu(): Promise<void> {
  // Hot-seat: pick both sides.
  const f1 = $<HTMLSelectElement>('f1');
  const f2 = $<HTMLSelectElement>('f2');
  fillFactionSelect(f1, PLAYABLE_FACTIONS[0]);
  fillFactionSelect(f2, PLAYABLE_FACTIONS[1] ?? PLAYABLE_FACTIONS[0]);
  for (const sel of document.querySelectorAll<HTMLSelectElement>('.map-select')) {
    sel.innerHTML = Object.values(OW_MAPS)
      .map((m) => `<option value="${m.id}">${esc(m.name)}</option>`)
      .join('');
  }
  // Every computer opponent, after the select's own options (Hot-seat, A friend). Faction bots play
  // their own faction, so picking one sets Red's faction.
  const botOptions = PLAY_BOTS.map((b) => `<option value="${b.id}">${esc(b.label)}</option>`).join('');
  const matchOpp = $<HTMLSelectElement>('match-opp');
  matchOpp.insertAdjacentHTML(
    'afterbegin',
    botOptions.replace('>Computer<', '>Computer, Normal (plays Red)<'),
  );
  matchOpp.value = 'normal';
  $<HTMLSelectElement>('online-opp').insertAdjacentHTML('beforeend', botOptions);
  const lockRed = () => {
    const f = playBot(matchOpp.value)?.faction;
    if (f) f2.value = f;
    f2.disabled = !!f;
  };
  matchOpp.addEventListener('change', lockRed);
  lockRed();
  // A skirmish has no boats to build, so maps whose armies can't reach each other are left out.
  const kind = $<HTMLSelectElement>('match-kind');
  const matchMap = $<HTMLSelectElement>('match-map');
  const fitMaps = () => {
    const battle = kind.value === 'battle';
    for (const o of matchMap.options) o.disabled = battle && !BATTLE_MAPS.includes(o.value);
    if (matchMap.selectedOptions[0]?.disabled) matchMap.value = BATTLE_MAPS[0]!;
  };
  kind.addEventListener('change', fitMaps);
  fitMaps();
  $('match-start').addEventListener('click', () => {
    const map = matchMap.value;
    const opp = $<HTMLSelectElement>('match-opp').value;
    const ai = opp === 'hotseat' ? '' : `&ai=p2&level=${opp}`;
    const battle = kind.value === 'battle' ? '&battle=1' : '';
    location.href = `${import.meta.env.BASE_URL}?mode=match&f1=${f1.value}&f2=${f2.value}&map=${map}${ai}${battle}`;
  });
  // Online: your side.
  const mine = $<HTMLSelectElement>('online-faction');
  fillFactionSelect(mine, remembered());
  const blurb = () => ($('faction-blurb').textContent = FACTIONS[mine.value]?.blurb ?? '');
  blurb();
  mine.addEventListener('change', () => {
    remember(mine.value);
    blurb();
  });

  const nameInput = $<HTMLInputElement>('online-name');
  const existing = loadIdentity();
  nameInput.value = existing?.name ?? '';
  nameInput.placeholder = 'Guest';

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
    } catch {
      /* server unreachable: the list just stays empty */
    }
  };

  $('online-new').addEventListener('click', async () => {
    try {
      const id = await ensureIdentity(nameInput.value.trim() || undefined);
      const opp = $<HTMLSelectElement>('online-opp').value;
      const g = await createGame(
        id,
        mine.value,
        $<HTMLSelectElement>('online-map').value,
        playBot(opp) ? (opp as AiLevel) : undefined,
      );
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
