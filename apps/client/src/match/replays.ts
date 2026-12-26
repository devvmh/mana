/**
 * Replays in the browser: finished offline matches are kept in localStorage (the last few),
 * online games come from the server once over, and any replay file (the simulator writes them
 * with --replays) can be opened. The viewer is a match where both seats play from the log.
 */
import { FACTIONS, parseReplay, type MatchReplay } from '@mana/engine';
import { $ } from '../ui.ts';
import type { ReplayControls } from './controller.ts';

const KEY = 'mana:replays';
const FILE_KEY = 'mana:replay-file';
const KEEP = 5;

export function listReplays(): MatchReplay[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.map(parseReplay).filter((r): r is MatchReplay => !!r) : [];
  } catch {
    return [];
  }
}

/** Keep a finished match's replay (newest first; the oldest drop off, or more if storage is full). */
export function keepReplay(r: MatchReplay): void {
  let list = [r, ...listReplays()].slice(0, KEEP);
  while (list.length > 0) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
      return;
    } catch {
      list = list.slice(0, -1);
    }
  }
}

export function titleOf(r: MatchReplay): string {
  if (r.title) return r.title;
  const f = r.start.ow.factions;
  return r.start.ow.playerOrder.map((p) => FACTIONS[f[p] ?? '']?.name ?? p).join(' vs ');
}

export function downloadReplay(r: MatchReplay): void {
  const blob = new Blob([JSON.stringify(r)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const when = new Date(r.at ?? Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  a.download = `mana-replay-${when}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * The replay the URL asks for: ?local=<i> (a kept match), ?online=<gameId> (from the server),
 * ?file=1 (one just opened from disk). Null: show the picker.
 */
export async function replayFromUrl(url: URL, base: string): Promise<MatchReplay | null> {
  const local = url.searchParams.get('local');
  if (local !== null) return listReplays()[Number(local)] ?? null;
  const online = url.searchParams.get('online');
  if (online) {
    const res = await fetch(`${base}api/games/${encodeURIComponent(online)}/replay`);
    if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? `HTTP ${res.status}`);
    return parseReplay(await res.json());
  }
  if (url.searchParams.has('file')) {
    try {
      return parseReplay(JSON.parse(sessionStorage.getItem(FILE_KEY) ?? 'null'));
    } catch {
      return null;
    }
  }
  return null;
}

/** The picker: kept matches, plus open a file (button or drop). */
export function showReplayPicker(): void {
  const box = $('replay-pick');
  box.hidden = false;
  const list = $('replay-list');
  const kept = listReplays();
  list.innerHTML = kept.length
    ? kept
        .map((r, i) => {
          const when = r.at ? new Date(r.at).toLocaleString() : '';
          return `<li><a class="menu-card" href="./?mode=replay&amp;local=${i}"><b>${titleOf(r)}</b><span>${when} · ${r.commands.length} moves</span></a></li>`;
        })
        .join('')
    : '<li class="muted">No finished games yet. Finish a match and it shows up here.</li>';
  const open = (file: File) => {
    void file.text().then((text) => {
      let r: MatchReplay | null;
      try {
        r = parseReplay(JSON.parse(text));
      } catch {
        r = null;
      }
      if (!r) {
        $('replay-error').textContent = `${file.name} isn't a Mana replay.`;
        return;
      }
      try {
        sessionStorage.setItem(FILE_KEY, text);
      } catch {
        $('replay-error').textContent = 'That replay is too big to open here.';
        return;
      }
      location.href = './?mode=replay&file=1';
    });
  };
  const input = $<HTMLInputElement>('replay-file');
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (f) open(f);
  });
  box.addEventListener('dragover', (e) => e.preventDefault());
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files[0];
    if (f) open(f);
  });
}

const SPEEDS: Record<string, number> = { '0.5': 1400, '1': 700, '2': 300, '4': 120, '8': 30 };

/** The control bar under the banner: restart, turn back, play/pause, step, turn on, speed, scrubber. */
export function initReplayBar(controls: () => ReplayControls | null, replay: MatchReplay): void {
  const bar = $('replay-bar');
  bar.hidden = false;
  const range = $<HTMLInputElement>('replay-range');
  const play = $<HTMLButtonElement>('replay-play');
  const pos = $('replay-pos');
  const c0 = controls()!;
  range.max = String(c0.length);
  const prevTurn = (c: ReplayControls) => [...c.turnStarts].reverse().find((t) => t < c.at) ?? 0;
  const nextTurn = (c: ReplayControls) => c.turnStarts.find((t) => t > c.at) ?? c.length;
  $('replay-restart').addEventListener('click', () => controls()?.seek(0));
  $('replay-back').addEventListener('click', () => {
    const c = controls();
    if (c) c.seek(prevTurn(c));
  });
  play.addEventListener('click', () => {
    const c = controls();
    if (!c) return;
    if (c.paused || c.at >= c.length) c.play();
    else c.pause();
  });
  $('replay-step').addEventListener('click', () => controls()?.step());
  $('replay-next').addEventListener('click', () => {
    const c = controls();
    if (c) c.seek(nextTurn(c));
  });
  $<HTMLSelectElement>('replay-speed').addEventListener('change', (e) => {
    controls()?.speed(SPEEDS[(e.target as HTMLSelectElement).value] ?? 700);
  });
  range.addEventListener('input', () => controls()?.seek(Number(range.value)));
  $('replay-download').addEventListener('click', () => downloadReplay(replay));
  const tick = () => {
    const c = controls();
    if (c) {
      if (document.activeElement !== range) range.value = String(c.at);
      const turn = c.turnStarts.filter((t) => t <= c.at).length;
      pos.textContent = `Move ${c.at} / ${c.length} · player turn ${turn} / ${c.turnStarts.length}`;
      const playing = !c.paused && c.at < c.length;
      play.textContent = playing ? 'Pause' : 'Play';
      play.setAttribute('aria-pressed', String(playing));
    }
    requestAnimationFrame(tick);
  };
  tick();
}
