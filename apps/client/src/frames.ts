import type { Ticker } from 'pixi.js';
import { settings } from './settings.ts';

/**
 * How often the board is drawn. Full rate while anything moves (a walk, a shot, a camera glide)
 * or the player is touching, scrolling or typing; slower while the board only idles (swaying,
 * breathing, heat shimmer); and only now and then when nothing idles ("Reduce motion", or no
 * GPU). Drawing a still board 60 times a second costs a phone its battery; without a GPU
 * (software WebGL: some old machines, virtual machines, CI) each frame costs ~100 ms of CPU.
 */
const IDLE_FPS = 30;
const STILL_FPS = 2;
/** Stay at full rate this long after the last input or animation frame. */
const LINGER_MS = 600;

let smoothUntil = 0;
let software = false;

/** Something is moving: draw at full rate for a little while. */
export function keepSmooth(): void {
  smoothUntil = performance.now() + LINGER_MS;
}

/** Idle life (swaying, breathing, heat): off with "Reduce motion", and without a GPU. */
export const idleMotion = (): boolean => !settings().reduceMotion && !software;

/** Does this browser draw WebGL on the CPU (SwiftShader, llvmpipe) rather than a GPU? */
export function detectSoftwareGl(): boolean {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl) return false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software/i.test(name);
}

/** Drive the ticker's frame cap from activity. Call once, with the app's ticker. */
export function paceFrames(ticker: Ticker, noGpu: boolean): void {
  software = noGpu;
  for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'resize'] as const)
    window.addEventListener(ev, keepSmooth, { passive: true });
  keepSmooth();
  const pace = () => {
    const fps = performance.now() < smoothUntil ? 0 : idleMotion() ? IDLE_FPS : STILL_FPS;
    if (ticker.maxFPS !== fps) ticker.maxFPS = fps;
  };
  // Checked every frame the ticker runs, and on every animation frame so a capped ticker wakes
  // up as soon as something starts moving.
  ticker.add(pace);
  const loop = () => {
    pace();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
