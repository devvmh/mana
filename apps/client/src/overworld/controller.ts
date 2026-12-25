import {
  applyOwCommand,
  attackableTargets,
  type CostField,
  dist,
  newSkirmish,
  type OwCommand,
  type OwEvent,
  type OwState,
  type OwUnit,
  type PathResult,
  planMove,
  reachOutline,
  unitCostField,
  unitDef,
  type Vec,
} from '@mana/engine';
import type { DispatchResult } from '../hell/controller.ts';
import { $, toast } from '../ui.ts';
import { OwRenderer, PLAYER_NAMES } from './render.ts';

const KEYWORD_TEXT: Record<string, string> = {
  dash: 'Dash: can attack, then keep moving',
  escape: 'Escape: after attacking, gets a fresh half move',
  fortify: 'Fortify: takes less damage if it held still last turn',
  stiff: 'Stiff: never strikes back',
  splash: 'Splash: half damage to enemies near the target',
};

/** Hot-seat Overworld skirmish: selection, move/attack input, previews, hand-off screen and HUD. */
export class OwController {
  state: OwState;
  private readonly renderer: OwRenderer;
  private selectedId: string | null = null;
  private field: { key: string; field: CostField; outline: [Vec, Vec][] } | null = null;
  private hoverPoint: Vec | null = null;
  private hoverPath: PathResult | null = null;
  private hoverTargetId: string | null = null;
  private pendingTouch: Vec | null = null;
  private showThreats = false;
  private lastEvents: OwEvent[] = [];
  private movedFrom: Record<string, Vec> = {};
  private log: string[] = [];

  constructor(seed: string, renderer: OwRenderer) {
    this.renderer = renderer;
    this.state = newSkirmish({ seed });
    this.bindHud();
    this.update();
  }

  newGame(seed: string) {
    this.state = newSkirmish({ seed });
    this.selectedId = null;
    this.lastEvents = [];
    this.log = [];
    $('ow-gameover').hidden = true;
    $('ow-handoff').hidden = true;
    this.update();
  }

  dispatch(cmd: OwCommand): DispatchResult {
    const before = this.state;
    const r = applyOwCommand(before, cmd);
    if (!r.ok) {
      toast(r.error);
      return r;
    }
    this.state = r.state;
    this.lastEvents = r.events;
    this.movedFrom = Object.fromEntries(Object.values(before.units).map((u) => [u.id, u.pos]));
    for (const e of r.events) {
      const line = this.describe(e, before);
      if (line) this.log.unshift(line);
    }
    this.log = this.log.slice(0, 60);
    this.hoverPath = null;
    this.pendingTouch = null;
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    if (
      cmd.type === 'endTurn' ||
      !sel ||
      (sel.movesLeft <= 0 && attackableTargets(this.state, sel).length === 0)
    ) {
      this.selectedId = null;
    }
    this.update();
    if (this.state.status === 'ended') this.showGameOver();
    else if (cmd.type === 'endTurn') this.showHandoff();
    return { ok: true };
  }

  private describe(e: OwEvent, before: OwState): string | null {
    const name = (id: string) => {
      const u = before.units[id];
      return u ? `${PLAYER_NAMES[u.owner] ?? u.owner} ${unitDef(u).name}` : 'unit';
    };
    switch (e.t) {
      case 'attacked':
        return `${name(e.attackerId)} hits ${name(e.targetId)} for ${e.damage}${e.killed ? ', <b class="red">killing it</b>' : ''}${
          e.retaliation
            ? `; takes ${e.retaliation} back${e.attackerKilled ? ' and <b class="red">dies</b>' : ''}`
            : ''
        }.`;
      case 'splashed':
        return `Splash hits ${name(e.unitId)} for ${e.damage}${e.killed ? ', <b class="red">killing it</b>' : ''}.`;
      case 'turnStarted':
        return `<b>Turn ${e.turn}: ${PLAYER_NAMES[e.player] ?? e.player}</b>`;
      case 'gameEnded':
        return `<b class="gold">${PLAYER_NAMES[e.winner] ?? e.winner} wins!</b>`;
      default:
        return null;
    }
  }

  unitAt(p: Vec): OwUnit | undefined {
    const hits = Object.values(this.state.units).filter((u) => dist(u.pos, p) <= unitDef(u).radius + 4);
    // Prefer fliers (drawn on top), then the closest.
    return hits.sort(
      (a, b) => Number(unitDef(b).air) - Number(unitDef(a).air) || dist(a.pos, p) - dist(b.pos, p),
    )[0];
  }

  tap(p: Vec, pointerType: string) {
    const s = this.state;
    if (s.status !== 'playing') return;
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    const hit = this.unitAt(p);
    if (sel && hit && hit.owner !== sel.owner) {
      if (attackableTargets(s, sel).some((t) => t.id === hit.id))
        this.dispatch({ type: 'attack', unitId: sel.id, targetId: hit.id });
      else toast(sel.hasAttacked ? 'Already attacked this turn.' : 'Out of range.');
      return;
    }
    if (hit && hit.owner === s.activePlayer) {
      this.selectedId = hit.id === this.selectedId ? null : hit.id;
      this.pendingTouch = null;
      this.update();
      return;
    }
    if (sel && !hit) {
      const plan = planMove(s, sel, p, this.fieldFor(sel)?.field);
      if (plan) {
        if (pointerType === 'touch' && (!this.pendingTouch || dist(this.pendingTouch, p) > 20)) {
          this.pendingTouch = p;
          this.setHover(p, true);
          return;
        }
        this.dispatch({ type: 'move', unitId: sel.id, to: p });
        return;
      }
      if (sel.movesLeft > 0) {
        toast("Can't reach there.");
        return;
      }
    }
    this.selectedId = null;
    this.update();
  }

  setHover(p: Vec | null, force = false) {
    if (this.pendingTouch && !force) return;
    this.hoverPoint = p;
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    const hit = p ? this.unitAt(p) : undefined;
    this.hoverTargetId = hit && sel && hit.owner !== sel.owner ? hit.id : null;
    this.hoverPath =
      sel && p && !hit && sel.movesLeft > 0 ? planMove(this.state, sel, p, this.fieldFor(sel)?.field) : null;
    this.update();
  }

  private fieldFor(u: OwUnit) {
    const key = `${this.state.version}:${u.id}`;
    if (this.field?.key !== key) {
      const field = unitCostField(this.state, u);
      this.field = { key, field, outline: u.movesLeft > 0 ? reachOutline(field, u.movesLeft) : [] };
    }
    return this.field;
  }

  toggleThreats() {
    this.showThreats = !this.showThreats;
    this.update();
  }

  selectNext() {
    const s = this.state;
    const ready = Object.values(s.units).filter(
      (u) => u.owner === s.activePlayer && (u.movesLeft > 0 || attackableTargets(s, u).length > 0),
    );
    if (ready.length === 0) return;
    const i = ready.findIndex((u) => u.id === this.selectedId);
    this.selectedId = ready[(i + 1) % ready.length]?.id ?? null;
    this.update();
  }

  cancel() {
    this.selectedId = null;
    this.pendingTouch = null;
    this.hoverPath = null;
    this.update();
  }

  update() {
    const s = this.state;
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    const f = sel ? this.fieldFor(sel) : null;
    this.renderer.render(s, {
      selectedId: this.selectedId,
      outline: f?.outline ?? [],
      attackable: sel ? attackableTargets(s, sel).map((u) => u.id) : [],
      hoverPath: this.hoverPath,
      hoverPoint: this.hoverPoint,
      hoverTargetId: this.hoverTargetId,
      showThreats: this.showThreats,
      lastEvents: this.lastEvents,
      movedFrom: this.movedFrom,
    });
    this.renderHud(sel);
  }

  private renderHud(sel: OwUnit | undefined) {
    const s = this.state;
    const player = PLAYER_NAMES[s.activePlayer] ?? s.activePlayer;
    $('ow-turn').textContent = String(s.turn);
    const who = $('ow-player');
    who.textContent = player;
    who.dataset.player = s.activePlayer;
    const count = (p: string) => Object.values(s.units).filter((u) => u.owner === p).length;
    $('ow-armies').textContent = s.playerOrder.map((p) => `${PLAYER_NAMES[p] ?? p} ${count(p)}`).join(' · ');
    $<HTMLButtonElement>('ow-threats').setAttribute('aria-pressed', String(this.showThreats));
    $<HTMLButtonElement>('ow-end').disabled = s.status !== 'playing';
    const info = $('ow-selection');
    if (sel) {
      const d = unitDef(sel);
      const kws = d.keywords.map((k) => KEYWORD_TEXT[k] ?? k).join(' · ');
      info.innerHTML = `<b>${d.name}</b> · HP ${sel.hp}/${d.hp} · move ${Math.round(sel.movesLeft)}/${d.move} · range ${d.range} · attack ${d.attack} ${d.attackType} vs ${d.armor} armor${
        sel.hasAttacked ? ' · <span class="muted">attacked</span>' : ''
      }<br><span class="muted">${d.blurb}${kws ? ` ${kws}.` : ''}</span>`;
    } else {
      info.textContent = `${player}: tap one of your units. Blue outline = how far it can go, dashed gold ring = attack range.`;
    }
    $('ow-log').innerHTML = this.log.map((l) => `<li>${l}</li>`).join('');
  }

  private showHandoff() {
    const name = PLAYER_NAMES[this.state.activePlayer] ?? this.state.activePlayer;
    $('ow-handoff-name').textContent = name;
    $('ow-handoff-name').dataset.player = this.state.activePlayer;
    $('ow-handoff').hidden = false;
  }

  private showGameOver() {
    const w = this.state.winner;
    $('ow-winner').textContent = `${(w && PLAYER_NAMES[w]) ?? w ?? 'Nobody'} wins!`;
    $('ow-gameover').hidden = false;
  }

  private bindHud() {
    $('ow-end').addEventListener('click', () => this.dispatch({ type: 'endTurn' }));
    $('ow-threats').addEventListener('click', () => this.toggleThreats());
    $('ow-next').addEventListener('click', () => this.selectNext());
    $('ow-handoff-go').addEventListener('click', () => ($('ow-handoff').hidden = true));
    $('ow-again').addEventListener('click', () => this.newGame(`${this.state.seed}+`));
    window.addEventListener('keydown', (e) => {
      if (document.body.dataset.mode !== 'skirmish') return;
      if (!$('ow-handoff').hidden) {
        if (e.key === 'Enter' || e.key === ' ') $('ow-handoff').hidden = true;
        return;
      }
      if (e.key === 'Enter' || e.key === 'e' || e.key === 'E') this.dispatch({ type: 'endTurn' });
      else if (e.key === 't' || e.key === 'T') this.toggleThreats();
      else if (e.key === 'Escape') this.cancel();
      else if (e.key === 'Tab') {
        e.preventDefault();
        this.selectNext();
      }
    });
  }
}
