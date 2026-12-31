import {
  type HellEvent,
  type Hex,
  hexToPixel,
  inMap,
  type MatchCommand,
  type MatchState,
  OW_MAPS,
  type OwEvent,
  pixelToHex,
  type Vec,
  type MatchReplay,
} from '@mana/engine';
import { type GameSummary, playBot } from '@mana/shared';
import { Application, Container, Point } from 'pixi.js';
import { Camera, type CameraState } from './camera.ts';
import { detectSoftwareGl, paceFrames } from './frames.ts';
import { type DispatchResult, HellController, randomSeed } from './hell/controller.ts';
import { HEX, HellRenderer } from './hell/render.ts';
import { initMenu } from './menu.ts';
import {
  HELL_TUTORIAL,
  HELL_TUTORIAL_SEED,
  newOverworldTutorial,
  overworldTutorial,
  runTutorial,
} from './tutorial.ts';
import { initReplayBar, replayFromUrl, showReplayPicker } from './match/replays.ts';
import { renderCodex } from './codex.ts';
import { loadArt, loadedArt } from './art.ts';
import { checkHealth, ManaSocket, type SocketStatus } from './net.ts';
import { askToJoin } from './join.ts';
import { ensureIdentity, fetchGame, inviteLink, joinGame, loadIdentity } from './online.ts';
import { $, toast } from './ui.ts';
import { MatchController, type MatchParts } from './match/controller.ts';
import { initAudio, setMood } from './audio.ts';
import { initSettingsUi } from './settings-ui.ts';
import { forgetMatch, matchKey } from './match/save.ts';
import { OwController } from './overworld/controller.ts';
import { OwRenderer } from './overworld/render.ts';

type Status = 'pending' | 'ok' | 'error';
export type Mode = 'menu' | 'hell' | 'skirmish' | 'match' | 'online' | 'codex' | 'replay';

/**
 * Test hook (docs/tech-design.md §10). Playwright reads and drives the game through this instead
 * of pixel-matching the canvas. It only exposes what the client already has.
 */
export type ManaTestHook = {
  ready: Promise<void>;
  mode: Mode;
  camera: () => CameraState;
  status: { server: Status; socket: Status; rttMs?: number };
  /** The active mode's game state (HellState or OwState). */
  state: () => unknown;
  /** Send a command to the active mode's game. */
  dispatch: (cmd: unknown) => DispatchResult;
  /** Screen (CSS pixel) position of a Hell hex centre. */
  hexToScreen: (h: Hex) => { x: number; y: number };
  /** Screen position of an Overworld point. */
  worldToScreen: (p: Vec) => { x: number; y: number };
  /** Match mode: which world is on screen. */
  view: () => string;
  /** Online mode: the game id, invite code (if a seat is open), your seat and status. */
  game: () => { gameId: string; invite: string | null; seat: string | null; status: string } | null;
  /** Ids of the pictures that loaded (none unless art is on: tests default to placeholders). */
  art: () => string[];
  /** Offline match: its replay so far. */
  recording?: () => unknown;
  /** Match mode: the green spots on show (where to unload, embark or land). */
  spots?: () => Vec[];
  /** Online: the game socket (tests cut it to check reconnecting). */
  socket?: ManaSocket;
};

declare global {
  interface Window {
    __mana?: ManaTestHook;
  }
}

const MODE_TAGS: Record<Mode, string> = {
  menu: 'Menu',
  hell: 'Hell sandbox',
  skirmish: 'Skirmish',
  match: 'Match',
  online: 'Online',
  codex: 'Encyclopedia',
  replay: 'Replay',
};

function setStatus(id: string, state: Status, text: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.dataset.state = state;
  el.textContent = text;
}

function pickMode(url: URL): Mode {
  if (url.searchParams.has('game')) return 'online';
  const m = url.searchParams.get('mode');
  if (m === 'hell' || m === 'skirmish' || m === 'menu' || m === 'match' || m === 'codex' || m === 'replay')
    return m;
  return url.searchParams.has('seed') ? 'hell' : 'menu';
}

async function start(hook: ManaTestHook): Promise<void> {
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('missing #stage');
  const url = new URL(location.href);
  const mode = pickMode(url);
  hook.mode = mode;
  hook.art = loadedArt;
  document.body.dataset.mode = mode;
  if (mode === 'match' || mode === 'online' || mode === 'replay') document.body.dataset.match = '1';
  const tag = document.getElementById('mode-tag');
  if (tag) tag.textContent = MODE_TAGS[mode];

  initSettingsUi();
  initAudio();
  setMood(mode === 'hell' ? 'hell' : mode === 'skirmish' ? 'overworld' : mode === 'codex' ? 'off' : 'menu');
  if (mode === 'codex') {
    renderCodex(document.getElementById('codex')!);
    return;
  }
  let socket: ManaSocket | null = null;
  /** The online match, told about drops and reconnects. */
  let onLink: ((st: SocketStatus) => void) | null = null;
  const onSocketStatus = (st: SocketStatus) => {
    onLink?.(st);
    hook.status.socket = st.connected ? 'ok' : 'error';
    if (st.rttMs !== undefined) hook.status.rttMs = st.rttMs;
    setStatus(
      'status-socket',
      hook.status.socket,
      st.connected
        ? `connected · ${st.rttMs ?? '?'} ms`
        : `reconnecting…${st.queued ? ` (${st.queued} move${st.queued === 1 ? '' : 's'} to send)` : ''}`,
    );
  };

  checkHealth()
    .then((h) => {
      hook.status.server = 'ok';
      setStatus('status-server', 'ok', `ok · engine ${h.engineVersion}`);
    })
    .catch((err: unknown) => {
      hook.status.server = 'error';
      setStatus('status-server', 'error', String(err instanceof Error ? err.message : err));
    });

  // The menu needs no sprites and no board: wire it up, and skip the renderer altogether (it
  // would cost seconds to start on a slow machine and keep redrawing an empty canvas).
  if (mode === 'menu') {
    void initMenu();
    socket = new ManaSocket({ onStatus: onSocketStatus });
    return;
  }
  // Replays: which one? Without one (or if it can't be had), show the picker and stop there.
  let replay: MatchReplay | null = null;
  if (mode === 'replay') {
    replay = await replayFromUrl(url, import.meta.env.BASE_URL).catch((err: unknown) => {
      showReplayPicker();
      $('replay-error').textContent =
        `Couldn't load that replay: ${err instanceof Error ? err.message : String(err)}`;
      return null;
    });
    if (!replay) {
      delete document.body.dataset.match;
      showReplayPicker();
      hook.mode = mode;
      return;
    }
  }

  const app = new Application();
  // Without a GPU, antialiasing costs a fifth of every frame: do without it there.
  const noGpu = detectSoftwareGl();
  await app.init({ resizeTo: window, background: '#120707', antialias: !noGpu, autoDensity: true });
  paceFrames(app.ticker, noGpu);
  stage.appendChild(app.canvas);
  // Fetch the art in the background; wait for it only just before the first board is drawn.
  // Online, the art waits until after the join step: its ~100 requests would queue the game
  // lookup behind them.
  let artLoad: Promise<void> | null = mode === 'online' ? null : loadArt();
  const art = () => (artLoad ??= loadArt());
  const world = new Container({ label: 'world' });
  app.stage.addChild(world);
  const camera = new Camera(world, app.canvas);
  hook.camera = () => camera.state;
  app.canvas.setAttribute('role', 'img');
  app.canvas.setAttribute(
    'aria-label',
    'Game board. Play with the panels and keys; the log describes everything that happens.',
  );
  // Keyboard camera: arrows pan, + and - zoom about the middle of the screen.
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)
      return;
    const step = 80;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const p = pan[e.key];
    if (p) {
      e.preventDefault();
      camera.panBy(p[0], p[1]);
    } else if (e.key === '+' || e.key === '=')
      camera.zoomAt(app.screen.width / 2, app.screen.height / 2, 1.2);
    else if (e.key === '-' || e.key === '_')
      camera.zoomAt(app.screen.width / 2, app.screen.height / 2, 1 / 1.2);
  });

  let seed = url.searchParams.get('seed');
  if (!seed && mode !== 'online') {
    seed = randomSeed();
    url.searchParams.set('seed', seed);
    history.replaceState(null, '', url);
  }

  if (mode === 'hell' || mode === 'skirmish') await art();
  if (mode === 'hell') {
    const renderer = new HellRenderer();
    world.addChild(renderer.root);
    const lesson = url.searchParams.get('tutorial') === 'hell';
    const game = new HellController(lesson ? HELL_TUTORIAL_SEED : (seed ?? randomSeed()), renderer);
    if (lesson) runTutorial(HELL_TUTORIAL, () => game.state);
    const { width, height } = renderer.extent(game.state);
    camera.fit(width, height, app.screen.width, app.screen.height, 60);
    const toHex = (p: { x: number; y: number }): Hex | null => {
      const h = pixelToHex(world.toLocal(new Point(p.x, p.y)), HEX);
      return inMap(game.state, h) ? h : null;
    };
    camera.onTap = (p, pointerType, _shift, button) => {
      const h = toHex(p);
      if (h && button !== 2) game.tap(h, pointerType);
      else game.cancel();
    };
    camera.onHover = (p) => game.setHover(p ? toHex(p) : null);
    hook.state = () => game.state;
    hook.dispatch = (cmd) => game.dispatch(cmd as Parameters<HellController['dispatch']>[0]);
    hook.hexToScreen = (h) => {
      const px = hexToPixel(h, HEX);
      const g = world.toGlobal(new Point(px.x, px.y));
      return { x: g.x, y: g.y };
    };
  } else if (mode === 'skirmish') {
    const renderer = new OwRenderer();
    world.addChild(renderer.root);
    const game = new OwController(seed ?? randomSeed(), renderer);
    camera.fit(game.state.map.width, game.state.map.height, app.screen.width, app.screen.height, 20);
    const toWorld = (p: { x: number; y: number }): Vec => {
      const l = renderer.root.toLocal(new Point(p.x, p.y));
      return { x: l.x, y: l.y };
    };
    camera.onTap = (p, pointerType, shift, button) => game.tap(toWorld(p), pointerType, shift, button);
    camera.onHover = (p) => game.setHover(p ? toWorld(p) : null);
    camera.onBox = (a, b, done) => game.box(toWorld(a), toWorld(b), done);
    camera.boxing = (press) => boxMode(press, game.multi);
    hook.state = () => game.state;
    hook.dispatch = (cmd) => game.dispatch(cmd as Parameters<OwController['dispatch']>[0]);
    hook.worldToScreen = (p) => {
      const g = renderer.root.toGlobal(new Point(p.x, p.y));
      return { x: g.x, y: g.y };
    };
  }

  if (mode === 'match' || mode === 'online' || mode === 'replay') {
    const owRenderer = new OwRenderer();
    const hellRenderer = new HellRenderer();
    const parts: MatchParts = { world, camera, screen: () => app.screen, owRenderer, hellRenderer };
    let match: MatchController;
    if (replay) {
      await art();
      match = new MatchController('replay', parts, { replay });
      initReplayBar(() => match.replayer, replay);
    } else if (mode === 'online') {
      let gameId = url.searchParams.get('game') ?? '';
      const invite = url.searchParams.get('invite');
      let id = loadIdentity();
      let first = await fetchGame(id, gameId).catch(() => null);
      if (!first) throw new Error('No such game.');
      // A retyped link may have the id's case wrong: carry on with the real one.
      if (first.game.gameId !== gameId) {
        gameId = first.game.gameId;
        url.searchParams.set('game', gameId);
        history.replaceState(null, '', url);
      }
      if (invite && !first.game.yourSeat && first.game.status === 'waiting') {
        const choice = await askToJoin(first.game, id?.name ?? '');
        id = await ensureIdentity(choice.name || undefined);
        try {
          await joinGame(id, gameId, invite, choice.faction);
        } catch (err) {
          toast(`Couldn't join: ${err instanceof Error ? err.message : String(err)}. Watching instead.`);
        }
      }
      if (invite) {
        url.searchParams.delete('invite');
        history.replaceState(null, '', url);
      }
      id ??= await ensureIdentity();
      first = await fetchGame(id, gameId);
      const remote = {
        seat: first.game.yourSeat,
        game: first.game,
        send: (cmd: MatchCommand, expectedVersion: number) =>
          socket?.send({ t: 'cmd', gameId, expectedVersion, cmd }),
      };
      await art();
      match = new MatchController(gameId, parts, { initial: first.view as MatchState, remote });
      const copy = document.getElementById('copy-invite') as HTMLButtonElement;
      const showInvite = (g: GameSummary) => {
        copy.hidden = !g.invite;
        copy.dataset.link = g.invite ? inviteLink(gameId, g.invite) : '';
      };
      showInvite(first.game);
      copy.addEventListener('click', () => {
        const link = copy.dataset.link ?? '';
        void navigator.clipboard?.writeText(link).then(
          () => toast('Invite link copied. Send it to your opponent.'),
          () => toast(link),
        );
      });
      socket = new ManaSocket({
        token: id.token,
        onStatus: onSocketStatus,
        onMessage: (msg) => {
          if (msg.t === 'view' && msg.gameId === gameId) {
            match.resync(msg.view as MatchState, msg.game);
            showInvite(msg.game);
          } else if (msg.t === 'update' && msg.gameId === gameId) {
            match.receive(
              msg.view as MatchState,
              msg.by,
              msg.cmd,
              msg.owEvents as OwEvent[],
              msg.hellEvents as HellEvent[],
              msg.game,
            );
            showInvite(msg.game);
          } else if (msg.t === 'reject' && msg.gameId === gameId) {
            toast(msg.reason);
          }
        },
      });
      socket.subscribe(gameId);
      onLink = (st) => match.connection(st);
      hook.socket = socket;
      hook.game = () => ({
        gameId,
        invite: remote.game.invite,
        seat: remote.seat,
        status: remote.game.status,
      });
    } else {
      const f1 = url.searchParams.get('f1');
      const f2 = url.searchParams.get('f2');
      // ?fresh=1 starts this match over instead of resuming its save.
      if (url.searchParams.has('fresh')) {
        forgetMatch(matchKey(url));
        url.searchParams.delete('fresh');
        history.replaceState(null, '', url);
      }
      await art();
      if (url.searchParams.get('tutorial') === 'overworld') {
        const initial = newOverworldTutorial();
        match = new MatchController('tutorial', parts, { initial, ai: ['p2'], aiLevel: 'passive' });
        runTutorial(overworldTutorial(initial), () => match.state);
      } else
        match = new MatchController(seed ?? randomSeed(), parts, {
          ...(f1 && f2 ? { factions: { p1: f1, p2: f2 } } : {}),
          ...(OW_MAPS[url.searchParams.get('map') ?? '']
            ? { map: OW_MAPS[url.searchParams.get('map')!]! }
            : {}),
          ai: (url.searchParams.get('ai') ?? '').split(',').filter((x) => x === 'p1' || x === 'p2'),
          ...(url.searchParams.get('aiDelay') ? { aiDelay: Number(url.searchParams.get('aiDelay')) } : {}),
          aiLevel: playBot(url.searchParams.get('level') ?? '')?.id ?? 'normal',
          battle: url.searchParams.get('battle') === '1',
          saveKey: matchKey(url),
        });
    }
    const toWorld = (p: { x: number; y: number }): Vec => {
      const l = owRenderer.root.toLocal(new Point(p.x, p.y));
      return { x: l.x, y: l.y };
    };
    const toHex = (p: { x: number; y: number }): Hex | null => {
      const h = pixelToHex(world.toLocal(new Point(p.x, p.y)), HEX);
      return inMap(match.state.hell, h) ? h : null;
    };
    camera.onBox = (a, b, done) => {
      if (match.acting && match.view === 'overworld') match.ow.box(toWorld(a), toWorld(b), done);
    };
    camera.boxing = (press) => (match.view === 'overworld' ? boxMode(press, match.ow.multi) : 'no');
    camera.onTap = (p, pointerType, shift, button) => {
      if (!match.acting) return;
      if (match.view === 'overworld') match.ow.tap(toWorld(p), pointerType, shift, button);
      else if (button === 2) match.hell.cancel();
      else {
        const h = toHex(p);
        if (h) match.hell.tap(h, pointerType);
        else match.hell.cancel();
      }
    };
    camera.onHover = (p) => {
      if (match.view === 'overworld') match.ow.setHover(p ? toWorld(p) : null);
      else match.hell.setHover(p ? toHex(p) : null);
    };
    hook.state = () => match.state;
    hook.dispatch = (cmd) => match.dispatch(cmd as Parameters<MatchController['dispatch']>[0]);
    hook.worldToScreen = (p) => {
      const g = owRenderer.root.toGlobal(new Point(p.x, p.y));
      return { x: g.x, y: g.y };
    };
    hook.hexToScreen = (h) => {
      const px = hexToPixel(h, HEX);
      const g = world.toGlobal(new Point(px.x, px.y));
      return { x: g.x, y: g.y };
    };
    hook.view = () => match.view;
    hook.spots = () => match.ow.greenSpots();
    hook.recording = () => match.recording();
  }

  socket ??= new ManaSocket({ onStatus: onSocketStatus });
}

let resolveReady!: () => void;
let rejectReady!: (err: unknown) => void;
const notReady = () => {
  throw new Error('no game in this mode');
};
const hook: ManaTestHook = {
  ready: new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  }),
  mode: 'menu',
  camera: () => ({ x: 0, y: 0, scale: 1 }),
  art: () => [],
  status: { server: 'pending', socket: 'pending' },
  state: notReady,
  dispatch: notReady,
  hexToScreen: notReady,
  worldToScreen: notReady,
  view: () => hook.mode,
  game: () => null,
};
window.__mana = hook;

start(hook).then(resolveReady, (err: unknown) => {
  console.error(err);
  rejectReady(err);
});

/**
 * Overworld presses: a left mouse drag draws a selection box (right or middle drag pans); a touch
 * drag pans, unless held still first or "Select several" is on, when it boxes.
 */
function boxMode(
  press: { pointerType: string; button: number; shift: boolean },
  multi: boolean,
): 'yes' | 'no' | 'hold' {
  if (press.pointerType === 'mouse') return press.button === 0 ? 'yes' : 'no';
  return press.shift || multi ? 'yes' : 'hold';
}
