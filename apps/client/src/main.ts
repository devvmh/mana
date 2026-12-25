import { Application, Container } from 'pixi.js';
import { Camera, type CameraState } from './camera.ts';
import { checkHealth, connectSocket } from './net.ts';
import { buildHellPreview } from './scene.ts';

type Status = 'pending' | 'ok' | 'error';

/**
 * Test hook (see docs/tech-design.md §10). Playwright reads game and camera state through this
 * instead of pixel-matching the canvas. It only exposes what the client already has.
 */
export type ManaTestHook = {
  ready: Promise<void>;
  camera: () => CameraState;
  status: { server: Status; socket: Status; rttMs?: number };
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
  const scene = buildHellPreview();
  world.addChild(scene.root);

  const camera = new Camera(world, app.canvas);
  camera.fit(scene.width, scene.height, app.screen.width, app.screen.height);
  hook.camera = () => camera.state;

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
const hook: ManaTestHook = {
  ready: new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  }),
  camera: () => ({ x: 0, y: 0, scale: 1 }),
  status: { server: 'pending', socket: 'pending' },
};
window.__mana = hook;

start(hook).then(resolveReady, (err: unknown) => {
  console.error(err);
  rejectReady(err);
});
