import { idleMotion, keepSmooth } from '../frames.ts';
import { animNow } from '../motion.ts';
import {
  applyHellCommand,
  attackTargets,
  cleanseTargets,
  gateAt,
  gateMoves,
  canAct,
  canSpawn,
  type Hex,
  type ApplyResult,
  type HellCommand,
  type HellEvent,
  type HellState,
  type Demon,
  explainDemon,
  foodCap,
  foodRation,
  hexKey,
  newHellGame,
  offeringHexes,
  playerUnits,
  reachableForUnit,
  spawnHexes,
  unitAt,
  unitCap,
  unitDanger,
  type UnitKind,
  hexToPixel,
  wellIncome,
} from '@mana/engine';
import { $, toast } from '../ui.ts';
import { onSettings } from '../settings.ts';
import { TUTOR_IMG } from '../tutorial.ts';
import { playHellEvents } from '../sounds.ts';
import { HellAnimator } from './anim.ts';
import { describeEvent } from './describe.ts';
import { HEX, HellRenderer, type RenderUi } from './render.ts';

export type DispatchResult = { ok: true } | { ok: false; error: string };

const BEST_KEY = 'mana.hell.best';
const readBest = (): number => {
  try {
    return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
};
const writeBest = (n: number) => {
  try {
    localStorage.setItem(BEST_KEY, String(n));
  } catch {
    /* private mode: best score just isn't remembered */
  }
};

/** In a match, Hell is the second half of a player's turn: the match owns state and ending the turn. */
/** The demon tutor: what this demon will do next phase and why, in plain words. */
export function demonTutor(s: HellState, d: Demon): string {
  const why = explainDemon(s, d);
  const who = d.kind === 'wanderer' ? '<b>Wanderer</b>' : '<b>Demon</b>';
  switch (why.kind) {
    case 'wander':
      return `${who}: passing through to the edge of Hell. It ignores everything, but eats whatever it bumps into.`;
    case 'drift':
      return `${who}: senses nothing worth chasing, so it wanders. It notices things within ${s.tuning.demon.sense} hexes; strong scents (a deep-well harvest, fresh Heat) carry much farther. A unit that stays still and isn't harvesting has no scent.`;
    case 'strike': {
      const what = why.scent.what === 'Heat' ? 'what is beside it' : why.scent.what;
      return `${who}: <b class="red">strikes</b> ${what} next to it this phase instead of moving. A demon only catches what is already beside it when the phase begins.`;
    }
    case 'hunt': {
      const sum = why.scent.parts.map((p) => `${p.label} ${p.value > 0 ? '+' : ''}${p.value}`).join(', ');
      const what = why.scent.what === 'Heat' ? 'the Heat' : why.scent.what;
      return `${who}: going for ${what} ${why.distance === 1 ? 'next door' : `${why.distance} hexes away`}${why.tie ? ' (tied with another; chance decides)' : ''}. Its pull is <b>${why.scent.total}</b> (${sum})${why.homeFade > 0 ? `, fading by ${why.homeFade} because it's far from where this demon started` : ''}, noticed from up to ${why.reach} hexes. It chases the strongest pull it notices; nearer wins a tie. Moving takes its whole phase: anything it walks up to gets a turn to slip away.`;
    }
  }
}

export type HellHost = {
  state: HellState;
  apply: (cmd: HellCommand) => ApplyResult;
  /** A player's Overworld treasury, shown instead of Hell's running total. */
  treasury: (pid: string) => number;
  /** Whose figures the HUD shows: your own seat, even while you peek during their turn. */
  viewer?: () => string | null;
  onChanged: (cmd: HellCommand, events: HellEvent[]) => void;
  /** Can the person at this screen act now? (Not during the computer's or an opponent's turn.) */
  acting?: () => boolean;
};

/** Owns the solo Hell game: state, selection, input and the DOM HUD. Rendering is delegated. */
export class HellController {
  state: HellState;
  private selectedId: string | null = null;
  /** A selected Gate-Shade (Thornwild): tap a neighbouring hex to move it. */
  private selectedGateId: string | null = null;
  private spawnKind: UnitKind | null = null;
  /** Choosing where a Warden's Offering lands. */
  private offering = false;
  private hover: Hex | null = null;
  /** A demon tapped for its explanation (touch has no hover). */
  private inspectDemonId: string | null = null;
  /** Touch has no hover: the first tap on a reachable hex previews, the second commits. */
  private pendingTouch: Hex | null = null;
  private lastEvents: HellEvent[] = [];
  private trailFrom: Record<string, Hex> = {};
  private log: string[] = [];

  private readonly renderer: HellRenderer;
  private readonly host: HellHost | null;
  private readonly anim = new HellAnimator((h) => hexToPixel(h, HEX));
  private ui: RenderUi | null = null;
  private shownIncome: number | null = null;
  private shownFor = '';

  constructor(seed: string, renderer: HellRenderer, host: HellHost | null = null) {
    this.renderer = renderer;
    this.host = host;
    this.state = host ? host.state : newHellGame({ seed });
    this.renderer.anim = this.anim;
    this.bindHud();
    // Settings that change the picture (team marks, motion) redraw at once.
    onSettings(() => this.update());
    this.update();
    // Redraw every frame while a playback runs, plus once after it ends to bring back intents.
    let was = false;
    const frame = () => {
      requestAnimationFrame(frame);
      const busy = this.anim.busy();
      if (busy) keepSmooth();
      if ((busy || was) && this.ui) this.renderer.render(this.state, this.ui);
      was = busy;
      // Heat and Sin stay alive between moves (held still with Reduce motion on).
      if (document.body.dataset.mode === 'hell')
        this.renderer.ambient(this.state, idleMotion() ? animNow() : 0);
    };
    requestAnimationFrame(frame);
  }

  /** Is a playback (walk, spawn, demon phase) still running? */
  get animating(): boolean {
    return this.anim.busy();
  }

  /** Point out what's about to happen (the computer's next move). */
  cue(hexes: Hex[]) {
    this.anim.cue(hexes);
  }

  newGame(seed: string) {
    this.state = newHellGame({ seed });
    this.selectedId = null;
    this.spawnKind = null;
    this.lastEvents = [];
    this.log = [];
    $('gameover').hidden = true;
    const url = new URL(location.href);
    url.searchParams.set('seed', seed);
    history.replaceState(null, '', url);
    this.update();
  }

  /** Match mode: take a fresh state from the host. */
  sync(state: HellState, events: HellEvent[] = []) {
    const before = this.state;
    this.state = state;
    if (events.length) {
      playHellEvents(events);
      this.anim.play(events, before, state);
      this.lastEvents = events;
      this.trailFrom = Object.fromEntries(before.demons.map((d) => [d.id, d.hex]));
      for (const e of events) {
        const line = describeEvent(e, before, this.state);
        if (line) this.log.unshift(line);
      }
      this.log = this.log.slice(0, 60);
    }
    if (state.activePlayer !== before.activePlayer) {
      this.selectedId = null;
      this.spawnKind = null;
    }
    this.update();
  }

  dispatch(cmd: HellCommand): DispatchResult {
    const before = this.state;
    const r = this.host ? this.host.apply(cmd) : applyHellCommand(before, cmd);
    if (!r.ok) {
      toast(r.error);
      return r;
    }
    this.state = r.state;
    playHellEvents(r.events);
    this.anim.play(r.events, before, r.state);
    this.trailFrom = Object.fromEntries(before.demons.map((d) => [d.id, d.hex]));
    this.lastEvents = r.events;
    for (const e of r.events) {
      const line = describeEvent(e, before, this.state);
      if (line) this.log.unshift(line);
    }
    this.log = this.log.slice(0, 60);
    if (cmd.type !== 'move' && cmd.type !== 'attack') this.selectedId = null;
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    if (sel && reachableForUnit(this.state, sel).size === 0 && attackTargets(this.state, sel).length === 0) {
      this.selectedId = null;
    }
    if (cmd.type === 'spawn' && !canSpawn(this.state, cmd.kind)) this.spawnKind = null;
    this.pendingTouch = null;
    this.update();
    if (this.host) this.host.onChanged(cmd, r.events);
    else if (this.state.status === 'ended') this.showGameOver();
    return { ok: true };
  }

  tap(h: Hex, pointerType: string) {
    const s = this.state;
    if (s.status !== 'playing') return;
    const selU = this.selectedId ? s.units[this.selectedId] : undefined;
    if (this.offering && selU) {
      if (offeringHexes(s, selU).some((x) => hexKey(x) === hexKey(h))) {
        this.offering = false;
        this.dispatch({ type: 'offering', unitId: selU.id, hex: h });
      } else {
        this.offering = false;
        this.update();
      }
      return;
    }
    if (this.spawnKind) {
      if (spawnHexes(s).some((x) => hexKey(x) === hexKey(h))) {
        this.dispatch({ type: 'spawn', kind: this.spawnKind, hex: h });
      } else {
        this.spawnKind = null;
        this.update();
      }
      return;
    }
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    if (sel) {
      // Cleansing (Tidecourt): a Husk next to you is cleansed, not fought: no Heat, no combat.
      const husk = cleanseTargets(s, sel).find((t) => hexKey(t.hex) === hexKey(h));
      if (husk) {
        this.dispatch({ type: 'cleanse', unitId: sel.id, huskId: husk.id });
        return;
      }
      const target = attackTargets(s, sel).find((t) => hexKey(t.hex) === hexKey(h));
      if (target) {
        this.dispatch({ type: 'attack', unitId: sel.id, targetId: target.id });
        return;
      }
      if (reachableForUnit(s, sel).has(hexKey(h))) {
        if (pointerType === 'touch' && (!this.pendingTouch || hexKey(this.pendingTouch) !== hexKey(h))) {
          this.pendingTouch = h;
          this.hover = h;
          this.update();
          return;
        }
        this.dispatch({ type: 'move', unitId: sel.id, to: h });
        return;
      }
    }
    const gate = this.selectedGateId ? s.gates.find((g) => g.id === this.selectedGateId) : undefined;
    if (gate && gateMoves(s, gate).some((x) => hexKey(x) === hexKey(h))) {
      this.dispatch({ type: 'moveGate', gateId: gate.id, to: h });
      this.selectedGateId = null;
      return;
    }
    const u = unitAt(s, h);
    const dm = s.demons.find((d) => hexKey(d.hex) === hexKey(h));
    this.inspectDemonId = dm && dm.id !== this.inspectDemonId ? dm.id : null;
    this.selectedId = u && u.owner === s.activePlayer ? u.id : null;
    const g = u ? undefined : gateAt(s, h);
    this.selectedGateId = g && g.mobile && g.owner === s.activePlayer ? g.id : null;
    this.pendingTouch = null;
    this.update();
  }

  setHover(h: Hex | null) {
    const k = (x: Hex | null) => (x ? hexKey(x) : '');
    if (k(h) === k(this.hover) || this.pendingTouch) return;
    this.hover = h;
    this.update();
  }

  startSpawn(kind: UnitKind) {
    if (!canSpawn(this.state, kind)) {
      toast(`Can't spawn a ${kind}: not enough Food, unit cap reached, or the gate is closed.`);
      return;
    }
    this.spawnKind = this.spawnKind === kind ? null : kind;
    this.selectedId = null;
    this.update();
  }

  startOffering() {
    const u = this.selectedId ? this.state.units[this.selectedId] : undefined;
    if (!u || offeringHexes(this.state, u).length === 0) {
      toast('Select a Cinder Warden that can act to make an Offering.');
      return;
    }
    this.offering = !this.offering;
    this.update();
  }

  cancel() {
    this.offering = false;
    this.spawnKind = null;
    this.selectedId = null;
    this.pendingTouch = null;
    this.update();
  }

  selectNext() {
    const units = playerUnits(this.state, this.state.activePlayer).filter(
      (u) => reachableForUnit(this.state, u).size > 0 || attackTargets(this.state, u).length > 0,
    );
    if (units.length === 0) return;
    const i = units.findIndex((u) => u.id === this.selectedId);
    this.selectedId = units[(i + 1) % units.length]?.id ?? null;
    this.spawnKind = null;
    this.update();
  }

  private previewState(sel: { id: string } | undefined): HellState | null {
    if (!sel || !this.hover) return null;
    const unit = this.state.units[sel.id];
    if (!unit || !reachableForUnit(this.state, unit).has(hexKey(this.hover))) return null;
    const r = applyHellCommand(this.state, { type: 'move', unitId: sel.id, to: this.hover });
    return r.ok ? r.state : null;
  }

  update() {
    const s = this.state;
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    const ui: RenderUi = {
      selectedId: this.selectedId,
      reachable: sel
        ? [...reachableForUnit(s, sel).values()].map((p) => p[p.length - 1]!).filter(Boolean)
        : this.selectedGateId
          ? gateMoves(
              s,
              s.gates.find((g) => g.id === this.selectedGateId)!,
            )
          : [],
      attackable: sel ? [...attackTargets(s, sel), ...cleanseTargets(s, sel)].map((t) => t.hex) : [],
      spawnable: this.spawnKind ? spawnHexes(s) : this.offering && sel ? offeringHexes(s, sel) : [],
      hover: this.hover,
      preview: this.previewState(sel),
      lastEvents: this.lastEvents,
      trailFrom: this.trailFrom,
    };
    this.ui = ui;
    this.renderer.render(s, ui);
    this.renderHud(sel?.id ?? null);
  }

  private renderHud(selectedId: string | null) {
    const s = this.state;
    // Your own figures (online, or against the computer), even while peeking during their turn.
    const pid = this.host?.viewer?.() ?? s.activePlayer;
    const p = s.players[pid];
    if (!p) return;
    const ration = foodRation(s, pid);
    const cap = ration > 0 ? foodCap(s, pid) : null;
    $('stat-turn').textContent = this.host ? String(s.turn) : `${s.turn} / ${s.maxTurns}`;
    $('stat-mana').textContent = String(this.host ? this.host.treasury(pid) : p.mana);
    // Next turn's harvest, live: it follows a hovered move's preview, then the move itself.
    const income = wellIncome(this.ui?.preview ?? s, pid);
    const el = $('stat-income');
    el.textContent = `+${income} / turn`;
    if (this.shownIncome !== null && income !== this.shownIncome && this.shownFor === pid) {
      el.classList.remove('up', 'down');
      void el.offsetWidth; // restart the flash
      el.classList.add(income > this.shownIncome ? 'up' : 'down');
    }
    this.shownIncome = income;
    this.shownFor = pid;
    const who = document.getElementById('stat-player');
    if (who) {
      who.textContent = pid === 'p2' ? 'Red' : 'Blue';
      who.dataset.player = pid;
    }
    const fmt = (n: number) => String(Math.round(n * 10) / 10);
    const next = (s.tuning.food.resupply ?? []).find((r) => r.turn > s.turn);
    $('stat-food').textContent =
      cap !== null
        ? `${fmt(p.food)} / ${cap}`
        : `${fmt(p.food)}${next ? ` (+${next.amount} on turn ${next.turn})` : ''}`;
    // Rations (matches) come every turn; the solo Hell game has set resupplies instead.
    $('stat-food-income-box').hidden = cap === null;
    $('stat-food-income').textContent =
      cap !== null && p.food >= cap ? `+0 / turn (full)` : `+${fmt(ration)} / turn`;
    $('stat-units').textContent = `${playerUnits(s, pid).length} / ${unitCap(s, pid)}`;
    const dBtn = $<HTMLButtonElement>('btn-delver');
    const wBtn = $<HTMLButtonElement>('btn-warden');
    dBtn.disabled = !canSpawn(s, 'delver');
    wBtn.disabled = !canSpawn(s, 'warden');
    dBtn.setAttribute('aria-pressed', String(this.spawnKind === 'delver'));
    wBtn.setAttribute('aria-pressed', String(this.spawnKind === 'warden'));
    $<HTMLButtonElement>('btn-end').disabled = s.status !== 'playing';
    const off = $<HTMLButtonElement>('btn-offering');
    const selUnit = selectedId ? s.units[selectedId] : undefined;
    off.hidden = !p.traits?.offering;
    off.disabled = !selUnit || offeringHexes(s, selUnit).length === 0;
    off.setAttribute('aria-pressed', String(this.offering));
    $('seed').textContent = s.seed;

    const info = $('selection');
    const u = selectedId ? s.units[selectedId] : undefined;
    const shade = this.selectedGateId ? s.gates.find((g) => g.id === this.selectedGateId) : undefined;
    const hoverDemon = this.hover ? s.demons.find((d) => hexKey(d.hex) === hexKey(this.hover!)) : undefined;
    const tutorDemon = hoverDemon ?? s.demons.find((d) => d.id === this.inspectDemonId);
    if (tutorDemon && !this.spawnKind && !this.offering) {
      info.innerHTML = `<img class="tutor-guide-inline" src="${TUTOR_IMG}" alt="" />${demonTutor(s, tutorDemon)}`;
    } else if (shade) {
      info.textContent =
        gateMoves(s, shade).length > 0
          ? 'Gate-Shade: tap a highlighted hex to move it one step (once a turn). Follow the good wells.'
          : 'Gate-Shade: it has already moved this turn (or is overrun).';
    } else if (this.offering) {
      info.textContent = `Offering: tap a hex within ${s.tuning.offering.range} to sacrifice this Warden and put +${s.tuning.offering.heat} Heat there. A lure for demons. Esc to cancel.`;
    } else if (this.spawnKind) {
      info.textContent = `Place a ${this.spawnKind}: tap a green hex by your gate. Esc to cancel.`;
    } else if (u) {
      const danger = unitDanger(s, u.id);
      const dangerText = {
        red: 'RED: a demon or larva gets it next phase',
        orange: 'orange: could be reached after that',
        safe: 'safe for now',
      }[danger];
      const acting = canAct(s, u)
        ? `${u.movesLeft} move${u.movesLeft === 1 ? '' : 's'} left`
        : 'just arrived, can act next turn';
      info.textContent = `${u.kind === 'warden' ? 'Warden' : 'Delver'} · HP ${u.hp}/${s.tuning.units[u.kind].hp} · ${acting} · ${dangerText}`;
    } else {
      info.textContent = this.host
        ? 'Spawn at your gate, harvest wells, dodge demons. Wardens can strike enemy units. End turn when done.'
        : 'Tap a unit to move it, or spawn one at your gate.';
    }
    $('log').innerHTML = this.log.map((l) => `<li>${l}</li>`).join('');
  }

  private showGameOver() {
    const s = this.state;
    const p = s.players[s.playerOrder[0] ?? 'p1'];
    if (!p) return;
    const best = readBest();
    const isBest = p.mana > best;
    if (isBest) writeBest(p.mana);
    $('go-score').textContent = String(p.mana);
    $('go-best').textContent = isBest ? 'New best!' : `Best: ${best}`;
    const st = p.stats;
    $('go-stats').innerHTML = [
      ['Harvested', st.harvested],
      ['Overrun bursts', st.burst],
      ['Devoured', st.devoured],
      ['Corrupted into Husks', st.corrupted],
      ['Killed by Larvae', st.killedByLarvae],
      ['Larvae killed', st.larvaeKilled],
      ['Husks cleared', st.husksCleared],
    ]
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
      .join('');
    $('gameover').hidden = false;
  }

  private bindHud() {
    $('btn-delver').addEventListener('click', () => this.startSpawn('delver'));
    $('btn-warden').addEventListener('click', () => this.startSpawn('warden'));
    $('btn-end').addEventListener('click', () => this.dispatch({ type: 'endTurn' }));
    $('btn-offering').addEventListener('click', () => this.startOffering());
    if (!this.host) {
      $('btn-new').addEventListener('click', () => this.newGame(randomSeed()));
      $('go-again').addEventListener('click', () => this.newGame(this.state.seed));
      $('go-new').addEventListener('click', () => this.newGame(randomSeed()));
    }
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || document.body.dataset.mode !== 'hell') return;
      if (this.host?.acting && !this.host.acting()) return;
      if (e.key === 'Enter' || e.key === 'e' || e.key === 'E') this.dispatch({ type: 'endTurn' });
      else if (e.key === 'd' || e.key === 'D') this.startSpawn('delver');
      else if (e.key === 'w' || e.key === 'W') this.startSpawn('warden');
      else if (e.key === 'o' || e.key === 'O') this.startOffering();
      else if (e.key === 'Escape') this.cancel();
      else if (e.key === 'Tab') {
        e.preventDefault();
        this.selectNext();
      } else return;
    });
  }
}

export function randomSeed(): string {
  const words = [
    'ash',
    'brim',
    'cinder',
    'dread',
    'ember',
    'fang',
    'gloom',
    'husk',
    'ichor',
    'maw',
    'pyre',
    'rift',
    'soot',
    'thorn',
    'vile',
    'wail',
  ];
  const w = () => words[Math.floor(Math.random() * words.length)];
  return `${w()}-${w()}-${Math.floor(Math.random() * 1000)}`;
}
