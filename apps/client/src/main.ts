import { type HellCommand, type HellState, type Hex, hexToPixel, pixelToHex, inMap } from '@mana/engine';
import { Application, Container, Point } from 'pixi.js';
import { Camera, type CameraState } from './camera.ts';
import { HellController, type DispatchResult, randomSeed } from './hell/controller.ts';
import { HEX, HellRenderer } from './hell/render.ts';
import { checkHealth, connectSocket } from './net.ts';

type Status = 'pending' | 'ok' | 'error';

/**
 * Test hook (docs/tech-design.md §10). Playwright reads and drives the game through this instead
 * of pixel-matching the canvas. It only exposes what the client already has.
 */
export type ManaTestHook = {
  ready: Promise<void>;
  camera: () => CameraState;
  status: { server: Status; socket: Status; rttMs?: number };
  state: () => HellState;
  dispatch: (cmd: HellCommand) => DispatchResult;
  /** Screen (CSS pixel) position of a hex centre, for clicking on it. */
  hexToScreen: (h: Hex) => { x: number; y: number };
};

declare global {
  interface Window {
    __mana?: ManaTestHook;
  }
}

function setStatus(id: string, state: Status, text: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.dataset.state = state;
  el.textContent = text;
}

async function start(hook: ManaTestHook): Promise<void> {
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('missing #stage');

  const app = new Application();
  await app.init({ resizeTo: window, background: '#120707', antialias: true, autoDensity: true });
  stage.appendChild(app.canvas);

  const world = new Container({ label: 'world' });
  app.stage.addChild(world);
  const renderer = new HellRenderer();
  world.addChild(renderer.root);

  const url = new URL(location.href);
  let seed = url.searchParams.get('seed');
  if (!seed) {
    seed = randomSeed();
    url.searchParams.set('seed', seed);
    history.replaceState(null, '', url);
  }
  const game = new HellController(seed, renderer);

  const camera = new Camera(world, app.canvas);
  const { width, height } = renderer.extent(game.state);
  camera.fit(width, height, app.screen.width, app.screen.height, 60);

  const toHex = (p: { x: number; y: number }): Hex | null => {
    const local = world.toLocal(new Point(p.x, p.y));
    const h = pixelToHex(local, HEX);
    return inMap(game.state, h) ? h : null;
  };
  camera.onTap = (p, pointerType) => {
    const h = toHex(p);
    if (h) game.tap(h, pointerType);
    else game.cancel();
  };
  camera.onHover = (p) => game.setHover(p ? toHex(p) : null);

  hook.camera = () => camera.state;
  hook.state = () => game.state;
  hook.dispatch = (cmd) => game.dispatch(cmd);
  hook.hexToScreen = (h) => {
    const g = world.toGlobal(new Point(hexToPixel(h, HEX).x, hexToPixel(h, HEX).y));
    return { x: g.x, y: g.y };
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
  throw new Error('game not started');
};
const hook: ManaTestHook = {
  ready: new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  }),
  camera: () => ({ x: 0, y: 0, scale: 1 }),
  status: { server: 'pending', socket: 'pending' },
  state: notReady,
  dispatch: notReady,
  hexToScreen: notReady,
};
window.__mana = hook;

start(hook).then(resolveReady, (err: unknown) => {
  console.error(err);
  rejectReady(err);
});
