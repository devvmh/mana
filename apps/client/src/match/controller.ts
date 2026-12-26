import {
  activePlayer,
  applyMatchCommand,
  type MatchApplyResult,
  type MatchCommand,
  type MatchPhase,
  type MatchState,
  FACTIONS,
  newMatch,
  type HellEvent,
  type OwEvent,
  type OwMap,
  type RngState,
  seedRng,
} from '@mana/engine';
import { MATCH_BOTS, type MatchBot } from '@mana/ai';
import type { GameSummary } from '@mana/shared';
import { type Container, Point } from 'pixi.js';
import type { Camera, CameraState } from '../camera.ts';
import { type DispatchResult, HellController } from '../hell/controller.ts';
import type { HellRenderer } from '../hell/render.ts';
import { OwController } from '../overworld/controller.ts';
import { type OwRenderer, PLAYER_NAMES } from '../overworld/render.ts';
import { $, toast } from '../ui.ts';

type Screen = { width: number; height: number };

/**
 * Online play: the server is authoritative. Commands are checked locally for instant feedback
 * and sent; end of turn (which rolls the demons' dice) waits for the server's result.
 */
export type MatchRemote = {
  /** Your seat, or null when watching. */
  seat: string | null;
  game: GameSummary;
  send: (cmd: MatchCommand, expectedVersion: number) => void;
};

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
/** How long the camera takes to glide to the computer's next action. */
const PAN_MS = 450;

export class MatchController {
  state: MatchState;
  readonly ow: OwController;
  readonly hell: HellController;
  view: MatchPhase = 'overworld';
  private readonly cameras: Partial<Record<MatchPhase, CameraState>> = {};
  private readonly parts: MatchParts;
  private lastPlayer: string;
  private readonly remote: MatchRemote | null;
  /** Online: an end of turn is in flight. */
  private pending = false;
  private readonly aiSeats: Set<string>;
  private readonly aiDelay: number;
  private readonly aiRng: RngState;
  private readonly bot: MatchBot;
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private aiSteps = 0;
  /** The computer's next command, held while the camera pans to it. */
  private aiNext: MatchCommand | null = null;
  /** Pause before the computer's next step (longer after something worth watching). */
  private aiWait = 0;

  constructor(
    seed: string,
    parts: MatchParts,
    opts: {
      initial?: MatchState;
      remote?: MatchRemote;
      factions?: Record<string, string>;
      map?: OwMap;
      /** Seats the computer plays (offline only). */
      ai?: string[];
      /** Milliseconds between the computer's commands, so you can follow along. */
      aiDelay?: number;
      /** How well the computer plays. */
      aiLevel?: 'easy' | 'normal';
    } = {},
  ) {
    this.parts = parts;
    this.aiSeats = new Set(opts.remote ? [] : (opts.ai ?? []));
    this.aiDelay = opts.aiDelay ?? 700;
    this.aiRng = seedRng(`${seed}:ai`);
    this.bot = MATCH_BOTS[opts.aiLevel ?? 'normal']!();
    this.remote = opts.remote ?? null;
    this.state =
      opts.initial ??
      newMatch({
        seed,
        ...(opts.factions ? { factions: opts.factions } : {}),
        ...(opts.map ? { map: opts.map } : {}),
      });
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
    parts.hellRenderer.setFactions(this.state.ow.factions);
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
    this.scheduleAi();
  }

  private nameOf(seat: string): string {
    const n = this.remote?.game.seats.find((x) => x.seat === seat)?.name;
    if (this.aiSeats.has(seat))
      return `Computer${this.bot.name === 'easy' ? ', Easy' : ''} (${PLAYER_NAMES[seat] ?? seat})`;
    return n ? `${n} (${PLAYER_NAMES[seat] ?? seat})` : (PLAYER_NAMES[seat] ?? seat);
  }

  /** Is it the computer's turn? Humans can't act then. */
  get aiTurn(): boolean {
    return this.state.status === 'playing' && this.aiSeats.has(activePlayer(this.state));
  }

  /**
   * Play the computer's turn one command at a time, slowly enough to follow: each step waits for
   * the last one's animation to finish, the camera pans to anything happening off-centre, and
   * moves and attacks are followed by a pause (aiDelay; quiet bookkeeping goes faster).
   */
  private scheduleAi() {
    if (this.aiTimer || !this.aiTurn) return;
    this.aiTimer = setTimeout(() => this.aiStep(), this.aiWait || this.aiDelay);
  }

  private aiStep() {
    this.aiTimer = null;
    if (!this.aiTurn) return;
    if (this.view === 'overworld' && this.ow.animating) {
      this.aiTimer = setTimeout(() => this.aiStep(), 60);
      return;
    }
    let cmd = this.aiNext;
    this.aiNext = null;
    if (!cmd) {
      // A safety valve: a turn is never more than 250 commands.
      cmd = ++this.aiSteps > 250 ? { type: 'endTurn' } : this.bot.nextCommand(this.state, this.aiRng);
      const focus = this.focusOf(cmd);
      if (focus && this.panTo(focus)) {
        this.aiNext = cmd;
        this.aiTimer = setTimeout(() => this.aiStep(), PAN_MS + 120);
        return;
      }
    }
    let r = applyMatchCommand(this.state, cmd);
    if (!r.ok) {
      cmd = this.state.phase === 'hell' ? { type: 'endTurn' } : { type: 'enterHell' };
      r = applyMatchCommand(this.state, cmd);
      if (!r.ok) r = applyMatchCommand(this.state, (cmd = { type: 'endTurn' }));
      if (!r.ok) return;
    }
    if (cmd.type === 'endTurn') this.aiSteps = 0;
    const visible = r.owEvents.length + r.hellEvents.length > 0;
    this.aiWait = visible ? this.aiDelay : Math.min(this.aiDelay, 150);
    this.state = r.state;
    this.ow.sync(r.state.ow, r.owEvents);
    this.hell.sync(r.state.hell, r.hellEvents);
    this.afterChange();
  }

  /** Where in the Overworld a computer command happens, if it's worth looking at. */
  private focusOf(cmd: MatchCommand): { x: number; y: number }[] | null {
    if (cmd.type !== 'ow' || this.view !== 'overworld') return null;
    const s = this.state.ow;
    const c = cmd.cmd;
    const unit = 'unitId' in c ? s.units[c.unitId] : undefined;
    if (!unit) return null;
    const pts = [unit.pos];
    if ('to' in c) pts.push(c.to);
    if ('targetId' in c) {
      const t = s.units[c.targetId] ?? s.buildings[c.targetId];
      if (t) pts.push(t.pos);
    }
    return pts;
  }

  /** Glide the camera so these world points are comfortably on screen. False if they already are. */
  private panTo(pts: { x: number; y: number }[]): boolean {
    const { owRenderer, camera, screen } = this.parts;
    const sc = screen();
    const g = pts.map((p) => owRenderer.root.toGlobal(new Point(p.x, p.y)));
    const mx = sc.width * 0.2;
    const my = sc.height * 0.2;
    if (g.every((p) => p.x > mx && p.x < sc.width - mx && p.y > my && p.y < sc.height - my)) return false;
    const cx = g.reduce((a, p) => a + p.x, 0) / g.length;
    const cy = g.reduce((a, p) => a + p.y, 0) / g.length;
    const dx = sc.width / 2 - cx;
    const dy = sc.height / 2 - cy;
    const t0 = performance.now();
    let done = 0;
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / PAN_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      camera.panBy(dx * (e - done), dy * (e - done));
      done = e;
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  }

  /** Apply a match command and keep both controllers in step. */
  private run(cmd: MatchCommand): MatchApplyResult {
    if (this.remote) {
      const { seat, game } = this.remote;
      if (game.status === 'waiting') return { ok: false, error: 'Waiting for an opponent to join.' };
      if (this.pending) return { ok: false, error: 'Waiting for the server…' };
      if (!seat || activePlayer(this.state) !== seat) {
        return { ok: false, error: `It's ${this.nameOf(activePlayer(this.state))}'s turn.` };
      }
      const r = applyMatchCommand(this.state, cmd);
      if (!r.ok) return r;
      this.remote.send(cmd, this.state.version);
      if (cmd.type === 'endTurn') {
        // The demon phase uses server-side randomness: show its real result when it arrives.
        this.pending = true;
        return { ok: true, state: this.state, owEvents: [], hellEvents: [] };
      }
      this.state = r.state;
      return r;
    }
    if (this.aiTurn) return { ok: false, error: 'The computer is playing its turn…' };
    const r = applyMatchCommand(this.state, cmd);
    if (r.ok) this.state = r.state;
    return r;
  }

  /** Online: the server applied a command (ours or theirs). */
  receive(
    view: MatchState,
    by: string,
    cmd: MatchCommand,
    owEvents: OwEvent[],
    hellEvents: HellEvent[],
    game: GameSummary,
  ) {
    if (!this.remote) return;
    this.remote.game = game;
    const ours = by === this.remote.seat && cmd.type !== 'endTurn';
    // Our own moves were already applied locally; skip echoes we're already past.
    if (ours && view.version <= this.state.version) {
      this.renderBanner();
      return;
    }
    if (cmd.type === 'endTurn') this.pending = false;
    this.state = view;
    this.ow.sync(view.ow, ours ? [] : owEvents);
    this.hell.sync(view.hell, ours ? [] : hellEvents);
    this.afterChange();
  }

  /** Online: a full view (on subscribe, reconnect, join, or after a rejected command). */
  resync(view: MatchState, game: GameSummary) {
    if (!this.remote) return;
    this.remote.game = game;
    this.pending = false;
    this.state = view;
    this.ow.sync(view.ow);
    this.hell.sync(view.hell);
    this.afterChange();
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
      $('ow-winner').textContent = `${w ? this.nameOf(w) : 'Nobody'} wins!`;
      $('ow-gameover').hidden = false;
      return;
    }
    if (this.view !== s.phase) this.show(s.phase);
    // Pass-the-device only when two humans share it.
    if (this.lastPlayer !== activePlayer(s) && !this.remote && this.aiSeats.size === 0) this.handoff();
    this.lastPlayer = activePlayer(s);
    this.renderBanner();
    this.scheduleAi();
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
    const mine =
      !this.remote ||
      (this.remote.game.status === 'playing' && activePlayer(this.state) === this.remote.seat);
    return this.view === this.state.phase && this.state.status === 'playing' && mine && !this.pending;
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
    const faction = s.ow.factions?.[p];
    name.textContent = `${this.nameOf(p)}${faction && faction !== 'generic' ? ` · ${FACTIONS[faction]?.name ?? faction}` : ''}`;
    name.dataset.player = p;
    const status = $('phase-status');
    if (!this.remote && this.aiSeats.size > 0) {
      status.textContent =
        s.status === 'ended' ? 'Game over' : this.aiTurn ? 'The computer is playing…' : 'Your turn';
      status.dataset.yours = String(!this.aiTurn);
    } else if (!this.remote) status.textContent = '';
    else if (this.remote.game.status === 'waiting') status.textContent = 'Waiting for an opponent to join';
    else if (s.status === 'ended') status.textContent = 'Game over';
    else if (this.pending) status.textContent = 'Demons are moving…';
    else status.textContent = activePlayer(s) === this.remote.seat ? 'Your turn' : 'Their turn';
    if (this.remote || this.aiSeats.size === 0)
      status.dataset.yours = String(!!this.remote && activePlayer(s) === this.remote.seat);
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
      if (this.remote) {
        location.href = import.meta.env.BASE_URL;
        return;
      }
      const url = new URL(location.href);
      url.searchParams.set('seed', `${this.state.seed}+`);
      location.href = url.toString();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'p' || e.key === 'P') $('peek').click();
    });
  }
}
