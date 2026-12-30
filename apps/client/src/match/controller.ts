import {
  hiddenFrom,
  activePlayer,
  canPact,
  applyMatchCommand,
  type MatchApplyResult,
  type MatchCommand,
  type MatchPhase,
  type MatchState,
  BUILDING_DEFS,
  FACTIONS,
  type Hex,
  newMatch,
  UNIT_DEFS,
  unitDef,
  type HellEvent,
  type OwEvent,
  type OwMap,
  type RngState,
  seedRng,
  type MatchReplay,
  ReplayCursor,
} from '@mana/engine';
import { MATCH_BOTS, type MatchBot } from '@mana/ai';
import { type GameSummary, playBot } from '@mana/shared';
import { type Container, Point } from 'pixi.js';
import type { Camera, CameraState } from '../camera.ts';
import { keepSmooth } from '../frames.ts';
import { type DispatchResult, HellController } from '../hell/controller.ts';
import type { HellRenderer } from '../hell/render.ts';
import { OwController } from '../overworld/controller.ts';
import { type OwRenderer, PLAYER_NAMES } from '../overworld/render.ts';
import { $, announce, toast } from '../ui.ts';
import { setMood } from '../audio.ts';
import { glideMs } from '../motion.ts';
import { forgetMatch, loadMatch, storeMatch } from './save.ts';
import { keepReplay } from './replays.ts';

/** What the replay bar can do with a replay. */
export type ReplayControls = {
  at: number;
  length: number;
  paused: boolean;
  turnStarts: number[];
  play(): void;
  pause(): void;
  step(): void;
  seek(n: number): void;
  speed(ms: number): void;
};

const clone = (s: MatchState): MatchState => JSON.parse(JSON.stringify(s)) as MatchState;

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
/** The opening view never zooms in further than this. */
const MAX_START_ZOOM = 1.6;
const PAN_MS = 550;
/** How long the computer's next action is pointed out before it happens. */
const CUE_MS = 650;
/** The camera zooms in at least this far to follow the computer (the whole-map view is ~0.5). */
const AI_ZOOM = 0.9;
/** Below this zoom the whole army is too small to read: frame the Sovereign instead. */
const HOME_MIN_ZOOM = 0.6;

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
  private aiDelay: number;
  private readonly aiRng: RngState;
  private readonly bot: MatchBot;
  /** Offline: where this match started and every command since (its replay). */
  private readonly start: MatchState | null;
  private readonly log: MatchCommand[];
  private kept = false;
  /** Watching a replay: both seats are played from the log, and nobody can act. */
  private readonly replay: { cursor: ReplayCursor; at: number; paused: boolean; once: boolean } | null;
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private aiSteps = 0;
  /** The computer's next command, held while the camera pans to it and it's pointed out. */
  private aiNext: { cmd: MatchCommand; stage: 'pan' | 'cue' | 'go' } | null = null;
  private viewTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the computer is doing, for the banner. */
  private aiCaption: string | null = null;
  /** Pause before the computer's next step (longer after something worth watching). */
  private aiWait = 0;
  /** Watchdog: how many times in a row the computer has waited on an animation. */
  private aiWaited = 0;
  private readonly saveKey: string | null;
  /** Standing orders are walking after To Hell: the switch to Hell waits for them. */
  private marching = false;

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
      aiLevel?: string;
      /** Offline: keep the match in localStorage under this key, so a reload resumes it. */
      saveKey?: string;
      /** Watch this replay instead of playing. */
      replay?: MatchReplay;
      /** A skirmish: ready-made armies, Overworld only. */
      battle?: boolean;
    } = {},
  ) {
    this.parts = parts;
    const replay = opts.replay ? new ReplayCursor(opts.replay) : null;
    this.replay = replay ? { cursor: replay, at: 0, paused: false, once: false } : null;
    if (replay) opts = { ...opts, initial: replay.at(0), ai: replay.replay.start.ow.playerOrder };
    this.aiSeats = new Set(opts.remote ? [] : (opts.ai ?? []));
    this.aiDelay = opts.aiDelay ?? 700;
    this.saveKey = opts.remote ? null : (opts.saveKey ?? null);
    const saved = this.saveKey ? loadMatch(this.saveKey) : null;
    this.aiRng = saved?.aiRng ?? seedRng(`${seed}:ai`);
    this.bot = this.replay
      ? {
          name: 'replay',
          nextCommand: () => this.replay!.cursor.replay.commands[this.replay!.at++] ?? { type: 'endTurn' },
        }
      : (MATCH_BOTS[opts.aiLevel ?? 'normal'] ?? MATCH_BOTS.normal!)();
    this.remote = opts.remote ?? null;
    this.state =
      opts.initial ??
      saved?.state ??
      newMatch({
        seed,
        ...(opts.factions ? { factions: opts.factions } : {}),
        ...(opts.map ? { map: opts.map } : {}),
        ...(opts.battle ? { battle: true } : {}),
      });
    const fresh = !opts.remote && !this.replay;
    this.start = fresh ? (saved?.start ?? (saved ? null : clone(this.state))) : null;
    this.log = fresh ? [...(saved?.log ?? [])] : [];
    this.lastPlayer = activePlayer(this.state);
    this.ow = new OwController(seed, parts.owRenderer, {
      state: this.state.ow,
      endLabel: this.state.battle ? 'End turn' : 'To Hell →',
      apply: (cmd) => {
        const r = this.run(cmd.type === 'endTurn' ? { type: 'enterHell' } : { type: 'ow', cmd });
        // Standing orders march as you leave for Hell: stay to watch them before switching.
        if (r.ok && cmd.type === 'endTurn') this.marching = r.owEvents.some((e) => e.t === 'moved');
        return r.ok ? { ok: true, state: r.state.ow, events: r.owEvents } : r;
      },
      onChanged: () => this.afterChange(),
      acting: () => this.acting,
      viewer: () => this.viewer,
      pact: {
        why: () => {
          const r = canPact(this.state, activePlayer(this.state));
          return typeof r === 'string' ? r : null;
        },
        run: () => {
          this.dispatch({ type: 'pact' });
        },
      },
    });
    parts.hellRenderer.setFactions(this.state.ow.factions);
    this.hell = new HellController(seed, parts.hellRenderer, {
      state: this.state.hell,
      treasury: (pid) => this.state.ow.mana[pid] ?? 0,
      viewer: () => this.viewer,
      acting: () => this.acting,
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
    if (saved) toast('Resumed your game.');
  }

  /** Offline: remember the match so a reload (or a dev server restart) picks it back up. */
  private save() {
    if (this.state.status === 'ended' && this.start && !this.kept) {
      this.kept = true;
      const r = this.recording();
      if (r) keepReplay(r);
    }
    if (!this.saveKey) return;
    if (this.state.status === 'ended') forgetMatch(this.saveKey);
    else
      storeMatch(this.saveKey, {
        state: this.state,
        aiRng: this.aiRng,
        ...(this.start ? { start: this.start, log: this.log } : {}),
      });
  }

  private nameOf(seat: string): string {
    if (this.replay) {
      const n = this.replay.cursor.replay.names?.[seat];
      return n ? `${n} (${PLAYER_NAMES[seat] ?? seat})` : (PLAYER_NAMES[seat] ?? seat);
    }
    const n = this.remote?.game.seats.find((x) => x.seat === seat)?.name;
    if (this.aiSeats.has(seat))
      return `${playBot(this.bot.name)?.label ?? 'Computer'} (${PLAYER_NAMES[seat] ?? seat})`;
    return n ? `${n} (${PLAYER_NAMES[seat] ?? seat})` : (PLAYER_NAMES[seat] ?? seat);
  }

  /** Is it the computer's turn? Humans can't act then. */
  get aiTurn(): boolean {
    if (this.replay && (this.replay.paused || this.replay.at >= this.replay.cursor.length)) return false;
    return this.state.status === 'playing' && this.aiSeats.has(activePlayer(this.state));
  }

  /** Keep the replay of an offline match. */
  private record(cmd: MatchCommand) {
    if (this.start) this.log.push(cmd);
  }

  /** The finished (or current) offline match as a replay, if it was recorded from the start. */
  recording(): MatchReplay | null {
    if (!this.start) return null;
    const f = this.state.ow.factions;
    const title = this.state.ow.playerOrder.map((p) => FACTIONS[f[p] ?? '']?.name ?? p).join(' vs ');
    const names = Object.fromEntries(this.state.ow.playerOrder.map((p) => [p, this.nameOf(p)]));
    return { v: 1, start: this.start, commands: [...this.log], names, title, at: Date.now() };
  }

  /** Replay controls (null when playing for real). */
  get replayer(): ReplayControls | null {
    const r = this.replay;
    if (!r) return null;
    return {
      at: r.at,
      length: r.cursor.length,
      paused: r.paused,
      turnStarts: r.cursor.turnStarts,
      play: () => {
        if (r.at >= r.cursor.length) this.seek(0);
        r.paused = false;
        this.renderBanner();
        this.scheduleAi();
      },
      pause: () => {
        r.paused = true;
        this.renderBanner();
      },
      step: () => {
        if (r.at >= r.cursor.length) return;
        r.paused = false;
        r.once = true;
        this.scheduleAi();
      },
      seek: (n: number) => this.seek(n),
      speed: (ms: number) => {
        this.aiDelay = ms;
      },
    };
  }

  /** Jump the replay to just after its first `n` commands (no animation). */
  private seek(n: number) {
    const r = this.replay;
    if (!r) return;
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.viewTimer) clearTimeout(this.viewTimer);
    this.aiTimer = this.viewTimer = null;
    this.aiNext = null;
    this.aiCaption = null;
    this.marching = false;
    r.once = false;
    r.at = Math.max(0, Math.min(r.cursor.length, n));
    this.state = r.cursor.at(r.at);
    this.ow.sync(this.state.ow);
    this.hell.sync(this.state.hell);
    $('ow-gameover').hidden = this.state.status !== 'ended';
    this.afterChange();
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

  /** Slow, watchable AI turns. A tiny aiDelay (the e2e tests) skips waits and cues. */
  private get watch(): boolean {
    return this.aiDelay >= 100;
  }

  /** Whose eyes the board is seen through: your seat online, the human vs the computer, else whoever is up. */
  get viewer(): string | null {
    if (this.remote) return this.remote.seat;
    // A replay sees everything, hidden Treewalkers included.
    if (this.replay) return null;
    const s = this.state;
    if (this.aiSeats.size > 0) return ['p1', 'p2'].find((p) => !this.aiSeats.has(p)) ?? activePlayer(s);
    return activePlayer(s);
  }

  private aiStep() {
    this.aiTimer = null;
    if (!this.aiTurn) return;
    const later = (ms: number) => (this.aiTimer = setTimeout(() => this.aiStep(), ms));
    if (this.watch && (this.viewTimer || this.ow.animating || this.hell.animating)) {
      // A watchdog: never wait more than 8 s for an animation (or a held view) to finish.
      if (++this.aiWaited < 130) {
        later(60);
        return;
      }
      console.warn('computer turn: stopped waiting for animations', {
        viewTimer: !!this.viewTimer,
        ow: this.ow.animating,
        hell: this.hell.animating,
      });
      if (this.viewTimer) {
        clearTimeout(this.viewTimer);
        this.viewTimer = null;
      }
      this.marching = false;
    }
    this.aiWaited = 0;
    if (!this.aiNext) {
      // A safety valve: a turn is never more than 250 commands.
      const cmd: MatchCommand =
        ++this.aiSteps > 250 ? { type: 'endTurn' } : this.bot.nextCommand(this.state, this.aiRng);
      this.aiNext = { cmd, stage: this.watch ? 'pan' : 'go' };
    }
    const next = this.aiNext;
    const focus = next.stage === 'go' ? null : this.focusOf(next.cmd);
    if (next.stage === 'pan') {
      next.stage = 'cue';
      if (focus?.world === 'ow' && this.view === 'overworld' && this.glideTo(focus.pts)) {
        later(PAN_MS + 120);
        return;
      }
    }
    if (next.stage === 'cue') {
      next.stage = 'go';
      this.aiCaption = this.captionOf(next.cmd);
      this.renderBanner();
      if (focus) {
        if (focus.world === 'ow') this.ow.cue(focus.pts);
        else this.hell.cue(focus.hexes);
        later(CUE_MS);
        return;
      }
    }
    this.aiNext = null;
    let cmd = next.cmd;
    let r = applyMatchCommand(this.state, cmd);
    if (!r.ok) {
      cmd = this.state.phase === 'hell' ? { type: 'endTurn' } : { type: 'enterHell' };
      r = applyMatchCommand(this.state, cmd);
      if (!r.ok) r = applyMatchCommand(this.state, (cmd = { type: 'endTurn' }));
      if (!r.ok) {
        console.error('computer turn: no legal command', r.error, next.cmd);
        toast(`The computer is stuck (${r.error}).`);
        return;
      }
    }
    // A new turn (an End turn, or a skirmish's turn ending as it leaves the Overworld) starts the
    // safety count again.
    if (cmd.type === 'endTurn' || r.owEvents.some((e) => e.t === 'turnStarted')) {
      this.aiSteps = 0;
      this.aiCaption = null;
    }
    const visible = r.owEvents.length + r.hellEvents.length > 0;
    this.aiWait = visible ? this.aiDelay : Math.min(this.aiDelay, 150);
    this.state = r.state;
    this.record(cmd);
    if (this.replay?.once) {
      this.replay.once = false;
      this.replay.paused = true;
    }
    // Enter Hell in a replay: watch the standing orders march first, as the player did.
    if (this.replay && cmd.type === 'enterHell') this.marching = r.owEvents.some((e) => e.t === 'moved');
    this.ow.sync(r.state.ow, r.owEvents);
    this.hell.sync(r.state.hell, r.hellEvents);
    this.afterChange();
  }

  /** Where a computer command happens: the actor first, then what it acts on. */
  private focusOf(
    cmd: MatchCommand,
  ): { world: 'ow'; pts: { x: number; y: number }[] } | { world: 'hell'; hexes: Hex[] } | null {
    if (cmd.type === 'ow') {
      const s = this.state.ow;
      const c = cmd.cmd;
      const actor =
        'unitId' in c ? s.units[c.unitId] : 'buildingId' in c ? s.buildings[c.buildingId] : undefined;
      if (!actor) return null;
      // Don't point the camera at an enemy hiding in the trees.
      if ('unitId' in c && this.hiddenMove(c.unitId)) return null;
      const pts = [actor.pos];
      if ('to' in c) pts.push(c.to);
      if ('pos' in c && c.pos) pts.push(c.pos);
      if ('targetId' in c) {
        const t = s.units[c.targetId] ?? s.buildings[c.targetId];
        if (t) pts.push(t.pos);
      }
      return { world: 'ow', pts };
    }
    if (cmd.type === 'hell') {
      const s = this.state.hell;
      const c = cmd.cmd;
      if (c.type === 'spawn') return { world: 'hell', hexes: [c.hex] };
      if (c.type === 'moveGate') {
        const g = s.gates.find((x) => x.id === c.gateId);
        return g ? { world: 'hell', hexes: [g.hex, c.to] } : null;
      }
      const u = s.units[c.unitId];
      if (!u) return null;
      const hexes = [u.hex];
      if (c.type === 'move') hexes.push(c.to);
      if (c.type === 'offering') hexes.push(c.hex);
      if (c.type === 'attack') {
        const t = s.units[c.targetId] ?? s.husks[c.targetId];
        if (t) hexes.push(t.hex);
      }
      if (c.type === 'cleanse') {
        const h = s.husks[c.huskId];
        if (h) hexes.push(h.hex);
      }
      return { world: 'hell', hexes };
    }
    return null;
  }

  /**
   * Back to the human's army after the computer's turn: all their units if they fit on screen at a
   * readable zoom, else their Sovereign.
   */
  private cameraHome() {
    const s = this.state.ow;
    const me = activePlayer(this.state);
    const mine = Object.values(s.units).filter((u) => u.owner === me);
    if (mine.length === 0) return;
    const sc = this.parts.screen();
    const xs = mine.map((u) => u.pos.x);
    const ys = mine.map((u) => u.pos.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    // The camera's scale maps world units to screen pixels (the world container is the only scale).
    const fit = Math.min(w > 0 ? (sc.width * 0.75) / w : Infinity, h > 0 ? (sc.height * 0.75) / h : Infinity);
    const sovereign = mine.find((u) => unitDef(u).sovereign);
    const pts = fit >= HOME_MIN_ZOOM || !sovereign ? mine.map((u) => u.pos) : [sovereign.pos];
    this.glideTo(pts, true);
  }

  /** The banner's line for what the computer is doing. */
  /** Is this unit hidden from the viewer, now or once its command lands? (Its moves are secret.) */
  private hiddenMove(unitId: string): boolean {
    const u = this.state.ow.units[unitId];
    return !!u && hiddenFrom(this.state.ow, u, this.viewer);
  }

  private captionOf(cmd: MatchCommand): string | null {
    if (cmd.type === 'enterHell') return 'goes down to Hell';
    if (cmd.type === 'ow' && 'unitId' in cmd.cmd && this.hiddenMove(cmd.cmd.unitId))
      return 'moves in the woods';
    if (cmd.type === 'endTurn') return 'ends its turn';
    if (cmd.type === 'pact') return 'makes the Pact of Embers: a demon is dragged out of Hell';
    if (cmd.type === 'ow') {
      const s = this.state.ow;
      const c = cmd.cmd;
      const unit = (id: string) => UNIT_DEFS[s.units[id]?.defId ?? '']?.name ?? 'unit';
      const target = (id: string) =>
        UNIT_DEFS[s.units[id]?.defId ?? '']?.name ??
        BUILDING_DEFS[s.buildings[id]?.defId ?? '']?.name ??
        'target';
      switch (c.type) {
        case 'move':
        case 'order':
          return `moves its ${unit(c.unitId)}`;
        case 'attack':
        case 'moveAttack':
          return `its ${unit(c.unitId)} attacks your ${target(c.targetId)}`;
        case 'build':
          return `starts a ${BUILDING_DEFS[c.defId]?.name ?? 'building'}`;
        case 'train':
        case 'trainFrom':
          return `trains a ${UNIT_DEFS[c.defId]?.name ?? 'unit'}`;
        case 'heal':
          return `heals its ${unit(c.unitId)}`;
        case 'forage':
          return `its ${unit(c.unitId)} forages`;
        case 'rite':
          return `its ${unit(c.unitId)} performs a rite`;
        case 'convert':
          return `its ${unit(c.unitId)} converts your ${target(c.targetId)}`;
        default:
          return null;
      }
    }
    if (cmd.type !== 'hell') return null;
    const s = this.state.hell;
    const c = cmd.cmd;
    const piece = (id: string) => (s.units[id]?.kind === 'warden' ? 'Warden' : 'Delver');
    switch (c.type) {
      case 'spawn':
        return `spawns a ${c.kind === 'warden' ? 'Warden' : 'Delver'}`;
      case 'move':
        return `moves its ${piece(c.unitId)}`;
      case 'attack':
        return s.husks[c.targetId]
          ? `its ${piece(c.unitId)} strikes a Husk`
          : `its ${piece(c.unitId)} strikes your ${piece(c.targetId)}`;
      case 'offering':
        return 'makes an Offering to the demons';
      case 'cleanse':
        return 'cleanses a Husk';
      case 'moveGate':
        return 'moves its Gate-Shade';
      default:
        return null;
    }
  }

  /**
   * Glide the camera to these world points, zooming in if the view is too far out to make out the
   * pieces. False if they're already comfortably in view.
   */
  /**
   * The opening Overworld view: your starting force fills about half the screen, and the other
   * half is the ground in front of it, toward the enemy. (Hell always opens showing all of Hell.)
   */
  private frameStart() {
    const { owRenderer, camera, screen } = this.parts;
    const s = this.state.ow;
    const me = this.viewer ?? activePlayer(this.state);
    const mine = [...Object.values(s.units), ...Object.values(s.buildings)].filter((u) => u.owner === me);
    if (mine.length === 0) return;
    const sc = screen();
    const from = camera.state;
    const local = mine
      .map((u) => owRenderer.root.toGlobal(new Point(u.pos.x, u.pos.y)))
      .map((p) => ({ x: (p.x - from.x) / from.scale, y: (p.y - from.y) / from.scale }));
    const pad = 70 / from.scale;
    let x0 = Math.min(...local.map((p) => p.x)) - pad;
    let x1 = Math.max(...local.map((p) => p.x)) + pad;
    let y0 = Math.min(...local.map((p) => p.y)) - pad;
    let y1 = Math.max(...local.map((p) => p.y)) + pad;
    // Toward the enemy's start (or the middle of the map): extend the box by its own size that way.
    const ownIdx = me === 'p2' ? 1 : 0;
    const foe = s.map.starts[1 - ownIdx] ?? { x: s.map.width / 2, y: s.map.height / 2 };
    const fg = owRenderer.root.toGlobal(new Point(foe.x, foe.y));
    const f = { x: (fg.x - from.x) / from.scale, y: (fg.y - from.y) / from.scale };
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const dx = f.x - cx;
    const dy = f.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const reach = Math.abs(ux) * (x1 - x0) + Math.abs(uy) * (y1 - y0);
    const ax = ux * reach;
    const ay = uy * reach;
    x0 = Math.min(x0, x0 + ax);
    x1 = Math.max(x1, x1 + ax);
    y0 = Math.min(y0, y0 + ay);
    y1 = Math.max(y1, y1 + ay);
    const scale = Math.min(MAX_START_ZOOM, sc.width / (x1 - x0), sc.height / (y1 - y0));
    if (scale <= from.scale) return;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    camera.restore({ x: sc.width / 2 - mx * scale, y: sc.height / 2 - my * scale, scale });
  }

  private glideTo(pts: { x: number; y: number }[], home = false): boolean {
    const { owRenderer, camera, screen } = this.parts;
    const sc = screen();
    const from = camera.state;
    const g = pts.map((p) => owRenderer.root.toGlobal(new Point(p.x, p.y)));
    const mx = sc.width * 0.2;
    const my = sc.height * 0.2;
    const inView = g.every((p) => p.x > mx && p.x < sc.width - mx && p.y > my && p.y < sc.height - my);
    if (!home && inView && from.scale >= AI_ZOOM * 0.95) return false;
    // In the camera's own (unscaled) coordinates, so the target is easy to place.
    const local = g.map((p) => ({ x: (p.x - from.x) / from.scale, y: (p.y - from.y) / from.scale }));
    const xs = local.map((p) => p.x);
    const ys = local.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const room = home ? 0.75 : 0.6;
    const fit = Math.min(w > 0 ? (sc.width * room) / w : Infinity, h > 0 ? (sc.height * room) / h : Infinity);
    // Following the computer only ever zooms in; coming home may zoom out to take in the army.
    const scale = home ? Math.min(AI_ZOOM, fit) : Math.max(from.scale, Math.min(AI_ZOOM, fit));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const to = { x: sc.width / 2 - cx * scale, y: sc.height / 2 - cy * scale, scale };
    const t0 = performance.now();
    const dur = glideMs(PAN_MS);
    const tick = () => {
      const k = dur <= 0 ? 1 : Math.min(1, (performance.now() - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      // Zoom about the moving centre so the action slides smoothly into the middle.
      const s = from.scale + (to.scale - from.scale) * e;
      const sx = sc.width / 2;
      const sy = sc.height / 2;
      const c0 = { x: (sx - from.x) / from.scale, y: (sy - from.y) / from.scale };
      const c = { x: c0.x + (cx - c0.x) * e, y: c0.y + (cy - c0.y) * e };
      camera.restore({ x: sx - c.x * s, y: sy - c.y * s, scale: s });
      keepSmooth();
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  }

  /** Give up: the other side wins. Online it goes straight to the server, even out of turn. */
  resign(): string | null {
    const s = this.state;
    if (this.replay || s.status !== 'playing') return 'The game is already over.';
    const who = this.viewer;
    if (!who) return 'You have no seat in this game.';
    if (this.remote) {
      this.remote.send({ type: 'resign', player: who }, s.version);
      return null;
    }
    if (this.aiTurn) return 'Wait for the computer to finish its turn.';
    const cmd: MatchCommand = { type: 'resign', player: who };
    const r = applyMatchCommand(s, cmd);
    if (!r.ok) return r.error;
    this.state = r.state;
    this.record(cmd);
    this.ow.sync(r.state.ow, r.owEvents);
    this.hell.sync(r.state.hell, r.hellEvents);
    this.afterChange();
    return null;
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
    if (this.replay) return { ok: false, error: 'This is a replay.' };
    if (this.aiTurn) return { ok: false, error: 'The computer is playing its turn…' };
    const r = applyMatchCommand(this.state, cmd);
    if (r.ok) {
      this.state = r.state;
      this.record(cmd);
    }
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

  /** Online: the connection dropped or came back. */
  connection(st: { connected: boolean; queued?: number }) {
    const was = this.link;
    this.link = { connected: st.connected, queued: st.queued ?? 0 };
    if (was.connected !== st.connected || was.queued !== this.link.queued) this.renderBanner();
    if (!was.connected && st.connected) toast('Back online.');
  }

  private link = { connected: true, queued: 0 };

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
    this.save();
    // Keep the idle controller's copy fresh (e.g. a destroyed Rift Anchor closes a Hell gate).
    if (this.ow.state !== s.ow) this.ow.sync(s.ow);
    if (this.hell.state !== s.hell) this.hell.sync(s.hell);
    if (s.status === 'ended') {
      this.renderBanner();
      const w = s.winner;
      $('ow-winner').textContent = `${w ? this.nameOf(w) : 'Nobody'} wins!`;
      // No Sovereign fell: the loser gave up.
      const loser = s.ow.playerOrder.find((p) => p !== w);
      const sovAlive =
        loser && Object.values(s.ow.units).some((u) => u.owner === loser && !u.demon && unitDef(u).sovereign);
      $('ow-gameover-why').textContent =
        loser && sovAlive ? `${this.nameOf(loser)} resigned.` : 'The enemy Sovereign has fallen.';
      $('ow-gameover').hidden = false;
      return;
    }
    // Your standing orders are marching (you just pressed To Hell): watch them, then go down.
    if (this.view === 'overworld' && s.phase === 'hell' && this.marching) {
      if (this.ow.animating) {
        if (!this.viewTimer)
          this.viewTimer = setTimeout(() => {
            this.viewTimer = null;
            this.afterChange();
          }, 100);
        return;
      }
      this.marching = false;
    }
    // Against the computer, let the demon phase play out before leaving Hell.
    if (
      this.view === 'hell' &&
      s.phase !== 'hell' &&
      this.aiSeats.size > 0 &&
      this.watch &&
      this.hell.animating
    ) {
      if (!this.viewTimer)
        this.viewTimer = setTimeout(() => {
          this.viewTimer = null;
          this.afterChange();
        }, 100);
      return;
    }
    if (this.view !== s.phase) this.show(s.phase);
    // The computer just finished: bring the camera back to the human's troops.
    if (
      this.watch &&
      !this.remote &&
      this.aiSeats.has(this.lastPlayer) &&
      !this.aiTurn &&
      this.view === 'overworld'
    )
      this.cameraHome();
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
    setMood(view === 'overworld' ? 'overworld' : 'hell');
    world.removeChildren();
    world.addChild(view === 'overworld' ? owRenderer.root : hellRenderer.root);
    document.body.dataset.mode = view === 'overworld' ? 'skirmish' : 'hell';
    const saved = this.cameras[view];
    const sc = screen();
    if (saved) camera.restore(saved);
    else if (view === 'overworld') {
      camera.fit(this.state.ow.map.width, this.state.ow.map.height, sc.width, sc.height, 20);
      this.frameStart();
    } else {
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
    // Never during the computer's turn: its units are the "active" ones then, not yours.
    return (
      this.view === this.state.phase &&
      this.state.status === 'playing' &&
      mine &&
      !this.pending &&
      !this.aiTurn
    );
  }

  private handoff() {
    const p = activePlayer(this.state);
    $('ow-handoff-name').textContent = PLAYER_NAMES[p] ?? p;
    $('ow-handoff-name').dataset.player = p;
    $('ow-handoff').hidden = false;
  }

  private announced = '';

  private renderBanner() {
    const s = this.state;
    const p = activePlayer(s);
    // Screen readers hear each new turn and phase.
    const said = `Turn ${s.ow.turn}. ${this.nameOf(p)}. ${s.phase === 'hell' ? 'Hell' : 'Overworld'}.`;
    if (said !== this.announced) {
      this.announced = said;
      announce(s.status === 'ended' ? `${s.winner ? this.nameOf(s.winner) : 'Nobody'} wins.` : said);
    }
    const name = $('phase-player');
    const faction = s.ow.factions?.[p];
    name.textContent = `${this.nameOf(p)}${faction && faction !== 'generic' ? ` · ${FACTIONS[faction]?.name ?? faction}` : ''}`;
    name.dataset.player = p;
    const status = $('phase-status');
    if (this.replay) {
      const r = this.replay;
      status.textContent =
        s.status === 'ended'
          ? 'Replay: game over'
          : r.paused
            ? 'Replay: paused'
            : `Replay: ${this.nameOf(p)} ${this.aiCaption ?? 'is playing…'}`;
      status.dataset.yours = 'false';
    } else if (!this.remote && this.aiSeats.size > 0) {
      status.textContent =
        s.status === 'ended'
          ? 'Game over'
          : this.aiTurn
            ? `The computer ${this.aiCaption ?? 'is playing…'}`
            : 'Your turn';
      status.dataset.yours = String(!this.aiTurn);
    } else if (!this.remote) status.textContent = '';
    else if (!this.link.connected)
      status.textContent = `Reconnecting…${this.link.queued ? ' your moves will be sent when back' : ''}`;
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
    peek.hidden = !!s.battle;
    $('resign').hidden = !!this.replay || s.status !== 'playing' || (!!this.remote && !this.remote.seat);
  }

  private bindUi() {
    // Resign asks twice: the first press arms it for a few seconds.
    const resign = $<HTMLButtonElement>('resign');
    let armed: ReturnType<typeof setTimeout> | null = null;
    const disarm = () => {
      if (armed) clearTimeout(armed);
      armed = null;
      resign.textContent = 'Resign';
      resign.classList.remove('danger');
    };
    resign.addEventListener('click', () => {
      if (!armed) {
        resign.textContent = 'Really resign?';
        resign.classList.add('danger');
        armed = setTimeout(disarm, 4000);
        return;
      }
      disarm();
      const why = this.resign();
      if (why) toast(why);
    });
    $('peek').addEventListener('click', () => this.show(this.view === 'overworld' ? 'hell' : 'overworld'));
    $('ow-handoff-go').addEventListener('click', () => ($('ow-handoff').hidden = true));
    const watch = $<HTMLButtonElement>('ow-replay');
    watch.hidden = !!this.replay;
    watch.addEventListener('click', () => {
      const url = new URL(import.meta.env.BASE_URL, location.href);
      url.searchParams.set('mode', 'replay');
      if (this.remote) url.searchParams.set('online', this.remote.game.gameId);
      else url.searchParams.set('local', '0');
      location.href = url.toString();
    });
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
