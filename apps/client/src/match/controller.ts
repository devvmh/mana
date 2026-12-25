import {
  activePlayer,
  applyMatchCommand,
  type MatchApplyResult,
  type MatchCommand,
  type MatchPhase,
  type MatchState,
  newMatch,
} from '@mana/engine';
import type { Container } from 'pixi.js';
import type { Camera, CameraState } from '../camera.ts';
import { type DispatchResult, HellController } from '../hell/controller.ts';
import type { HellRenderer } from '../hell/render.ts';
import { OwController } from '../overworld/controller.ts';
import { type OwRenderer, PLAYER_NAMES } from '../overworld/render.ts';
import { $, toast } from '../ui.ts';

type Screen = { width: number; height: number };

export type MatchParts = {
  world: Container;
  camera: Camera;
  screen: () => Screen;
  owRenderer: OwRenderer;
  hellRenderer: HellRenderer;
};

/**
 * A hot-seat match: one Overworld controller and one Hell controller, each embedded with the
 * match as host. Shows the world for the current phase (or the other one, to peek), keeps a
 * camera per world, and puts up the pass-the-device screen between players.
 */
export class MatchController {
  state: MatchState;
  readonly ow: OwController;
  readonly hell: HellController;
  view: MatchPhase = 'overworld';
  private readonly cameras: Partial<Record<MatchPhase, CameraState>> = {};
  private readonly parts: MatchParts;
  private lastPlayer: string;

  constructor(seed: string, parts: MatchParts) {
    this.parts = parts;
    this.state = newMatch({ seed });
    this.lastPlayer = activePlayer(this.state);
    this.ow = new OwController(seed, parts.owRenderer, {
      state: this.state.ow,
      endLabel: 'To Hell →',
      apply: (cmd) => {
        const r = this.run(cmd.type === 'endTurn' ? { type: 'enterHell' } : { type: 'ow', cmd });
        return r.ok ? { ok: true, state: r.state.ow, events: r.owEvents } : r;
      },
      onChanged: () => this.afterChange(),
    });
    this.hell = new HellController(seed, parts.hellRenderer, {
      state: this.state.hell,
      treasury: () => this.state.ow.mana[activePlayer(this.state)] ?? 0,
      apply: (cmd) => {
        const r = this.run(cmd.type === 'endTurn' ? { type: 'endTurn' } : { type: 'hell', cmd });
        if (!r.ok) return r;
        if (cmd.type === 'endTurn') this.ow.sync(r.state.ow, r.owEvents);
        return { ok: true, state: r.state.hell, events: r.hellEvents };
      },
      onChanged: () => this.afterChange(),
    });
    this.bindUi();
    this.show('overworld', true);
    this.renderBanner();
  }

  /** Apply a match command and keep both controllers in step. */
  private run(cmd: MatchCommand): MatchApplyResult {
    const r = applyMatchCommand(this.state, cmd);
    if (r.ok) this.state = r.state;
    return r;
  }

  /** For tests and tools: drive the match directly. */
  dispatch(cmd: MatchCommand): DispatchResult {
    const r = this.run(cmd);
    if (!r.ok) {
      toast(r.error);
      return r;
    }
    this.ow.sync(r.state.ow, r.owEvents);
    this.hell.sync(r.state.hell, r.hellEvents);
    this.afterChange();
    return { ok: true };
  }

  private afterChange() {
    const s = this.state;
    // Keep the idle controller's copy fresh (e.g. a destroyed Rift Anchor closes a Hell gate).
    if (this.ow.state !== s.ow) this.ow.sync(s.ow);
    if (this.hell.state !== s.hell) this.hell.sync(s.hell);
    if (s.status === 'ended') {
      this.renderBanner();
      const w = s.winner;
      $('ow-winner').textContent = `${(w && PLAYER_NAMES[w]) ?? w ?? 'Nobody'} wins!`;
      $('ow-gameover').hidden = false;
      return;
    }
    if (this.view !== s.phase) this.show(s.phase);
    if (this.lastPlayer !== activePlayer(s)) this.handoff();
    this.lastPlayer = activePlayer(s);
    this.renderBanner();
  }

  /** Switch the visible world, remembering each world's camera. */
  show(view: MatchPhase, first = false) {
    const { world, camera, screen, owRenderer, hellRenderer } = this.parts;
    if (!first) this.cameras[this.view] = camera.state;
    this.view = view;
    world.removeChildren();
    world.addChild(view === 'overworld' ? owRenderer.root : hellRenderer.root);
    document.body.dataset.mode = view === 'overworld' ? 'skirmish' : 'hell';
    const saved = this.cameras[view];
    const sc = screen();
    if (saved) camera.restore(saved);
    else if (view === 'overworld')
      camera.fit(this.state.ow.map.width, this.state.ow.map.height, sc.width, sc.height, 20);
    else {
      const { width, height } = hellRenderer.extent(this.state.hell);
      camera.fit(width, height, sc.width, sc.height, 60);
    }
    if (view === 'overworld') this.ow.update();
    else this.hell.update();
    this.renderBanner();
  }

  /** Input goes to the visible world only while it is that world's phase. */
  get acting(): boolean {
    return this.view === this.state.phase && this.state.status === 'playing';
  }

  private handoff() {
    const p = activePlayer(this.state);
    $('ow-handoff-name').textContent = PLAYER_NAMES[p] ?? p;
    $('ow-handoff-name').dataset.player = p;
    $('ow-handoff').hidden = false;
  }

  private renderBanner() {
    const s = this.state;
    const p = activePlayer(s);
    const name = $('phase-player');
    name.textContent = PLAYER_NAMES[p] ?? p;
    name.dataset.player = p;
    $('phase-name').textContent = s.phase === 'overworld' ? 'Overworld' : 'Hell';
    $('phase-turn').textContent = String(s.ow.turn);
    const peek = $<HTMLButtonElement>('peek');
    peek.textContent = this.view === 'overworld' ? 'Peek at Hell' : 'Peek at Overworld';
    if (this.view !== s.phase) peek.textContent = `Back to ${s.phase === 'overworld' ? 'Overworld' : 'Hell'}`;
    $('phase-banner').dataset.peeking = String(this.view !== s.phase);
  }

  private bindUi() {
    $('peek').addEventListener('click', () => this.show(this.view === 'overworld' ? 'hell' : 'overworld'));
    $('ow-handoff-go').addEventListener('click', () => ($('ow-handoff').hidden = true));
    $('ow-again').addEventListener('click', () => {
      const url = new URL(location.href);
      url.searchParams.set('seed', `${this.state.seed}+`);
      location.href = url.toString();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'p' || e.key === 'P') $('peek').click();
    });
  }
}
