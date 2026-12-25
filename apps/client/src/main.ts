import { type Hex, hexToPixel, inMap, pixelToHex, type Vec } from '@mana/engine';
import { Application, Container, Point } from 'pixi.js';
import { Camera, type CameraState } from './camera.ts';
import { type DispatchResult, HellController, randomSeed } from './hell/controller.ts';
import { HEX, HellRenderer } from './hell/render.ts';
import { checkHealth, connectSocket } from './net.ts';
import { MatchController } from './match/controller.ts';
import { OwController } from './overworld/controller.ts';
import { OwRenderer } from './overworld/render.ts';

type Status = 'pending' | 'ok' | 'error';
export type Mode = 'menu' | 'hell' | 'skirmish' | 'match';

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
};

declare global {
  interface Window {
    __mana?: ManaTestHook;
  }
}

const MODE_TAGS: Record<Mode, string> = {
  menu: 'M3',
  hell: 'Hell sandbox',
  skirmish: 'Skirmish',
  match: 'Match',
};

function setStatus(id: string, state: Status, text: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.dataset.state = state;
  el.textContent = text;
}

function pickMode(url: URL): Mode {
  const m = url.searchParams.get('mode');
  if (m === 'hell' || m === 'skirmish' || m === 'menu' || m === 'match') return m;
  return url.searchParams.has('seed') ? 'hell' : 'menu';
}

async function start(hook: ManaTestHook): Promise<void> {
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('missing #stage');
  const url = new URL(location.href);
  const mode = pickMode(url);
  hook.mode = mode;
  document.body.dataset.mode = mode;
  if (mode === 'match') document.body.dataset.match = '1';
  const tag = document.getElementById('mode-tag');
  if (tag) tag.textContent = MODE_TAGS[mode];

  const app = new Application();
  await app.init({ resizeTo: window, background: '#120707', antialias: true, autoDensity: true });
  stage.appendChild(app.canvas);
  const world = new Container({ label: 'world' });
  app.stage.addChild(world);
  const camera = new Camera(world, app.canvas);
  hook.camera = () => camera.state;

  let seed = url.searchParams.get('seed');
  if (!seed && mode !== 'menu') {
    seed = randomSeed();
    url.searchParams.set('seed', seed);
    history.replaceState(null, '', url);
  }

  if (mode === 'hell') {
    const renderer = new HellRenderer();
    world.addChild(renderer.root);
    const game = new HellController(seed ?? randomSeed(), renderer);
    const { width, height } = renderer.extent(game.state);
    camera.fit(width, height, app.screen.width, app.screen.height, 60);
    const toHex = (p: { x: number; y: number }): Hex | null => {
      const h = pixelToHex(world.toLocal(new Point(p.x, p.y)), HEX);
      return inMap(game.state, h) ? h : null;
    };
    camera.onTap = (p, pointerType) => {
      const h = toHex(p);
      if (h) game.tap(h, pointerType);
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
    camera.onTap = (p, pointerType) => game.tap(toWorld(p), pointerType);
    camera.onHover = (p) => game.setHover(p ? toWorld(p) : null);
    hook.state = () => game.state;
    hook.dispatch = (cmd) => game.dispatch(cmd as Parameters<OwController['dispatch']>[0]);
    hook.worldToScreen = (p) => {
      const g = renderer.root.toGlobal(new Point(p.x, p.y));
      return { x: g.x, y: g.y };
    };
  }

  if (mode === 'match') {
    const owRenderer = new OwRenderer();
    const hellRenderer = new HellRenderer();
    const match = new MatchController(seed ?? randomSeed(), {
      world,
      camera,
      screen: () => app.screen,
      owRenderer,
      hellRenderer,
    });
    const toWorld = (p: { x: number; y: number }): Vec => {
      const l = owRenderer.root.toLocal(new Point(p.x, p.y));
      return { x: l.x, y: l.y };
    };
    const toHex = (p: { x: number; y: number }): Hex | null => {
      const h = pixelToHex(world.toLocal(new Point(p.x, p.y)), HEX);
      return inMap(match.state.hell, h) ? h : null;
    };
    camera.onTap = (p, pointerType) => {
      if (!match.acting) return;
      if (match.view === 'overworld') match.ow.tap(toWorld(p), pointerType);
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
  }

  checkHealth()
    .then((h) => {
      hook.status.server = 'ok';
      setStatus('status-server', 'ok', `ok · engine ${h.engineVersion}`);
    })
    .catch((err: unknown) => {
      hook.status.server = 'error';
      setStatus('status-server', 'error', String(err instanceof Error ? err.message : err));
    });

  connectSocket((s) => {
    hook.status.socket = s.connected ? 'ok' : 'error';
    if (s.rttMs !== undefined) hook.status.rttMs = s.rttMs;
    setStatus(
      'status-socket',
      hook.status.socket,
      s.connected ? `connected · ${s.rttMs ?? '?'} ms` : 'disconnected',
    );
  });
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
  status: { server: 'pending', socket: 'pending' },
  state: notReady,
  dispatch: notReady,
  hexToScreen: notReady,
  worldToScreen: notReady,
  view: () => hook.mode,
};
window.__mana = hook;

start(hook).then(resolveReady, (err: unknown) => {
  console.error(err);
  rejectReady(err);
});
