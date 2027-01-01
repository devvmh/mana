import {
  applyOwCommand,
  factionOf,
  PACT_COST,
  approachSpot,
  orderRoute,
  canQueue,
  CAMO_REVEAL,
  camouflaged,
  hiddenFrom,
  attackableTargets,
  canHit,
  targetOf,
  calledCost,
  canForage,
  canScorch,
  canActOw,
  canEmbark,
  canLand,
  embarkSpots,
  landSpots,
  embarkCostOf,
  forestGuardAt,
  friendsInFire,
  roundVec,
  canTrainFrom,
  planRite,
  RITE_COST,
  trainPrice,
  convertTargets,
  HEAL_AMOUNT,
  healTargets,
  buildingDef,
  buildableBy,
  buildCost,
  HALL_REBUILD,
  canTrain,
  type CostField,
  dist,
  BUILDING_DEFS,
  UNIT_DEFS,
  newSkirmish,
  type OwApplyResult,
  type OwCommand,
  type OwEvent,
  type OwState,
  type OwUnit,
  type PathResult,
  placeProblem,
  PLACE_REACH,
  planBridge,
  planBuild,
  planMove,
  reachOutline,
  unitCostField,
  unitDef,
  type Vec,
  formationSpots,
} from '@mana/engine';
import { idleMotion, keepSmooth } from '../frames.ts';
import type { DispatchResult } from '../hell/controller.ts';
import { $, toast } from '../ui.ts';
import { playOwEvents } from '../sounds.ts';
import { onSettings } from '../settings.ts';
import { buildingCard, esc, KEYWORD_TEXT, terrainTraits, unitCard } from '../codex.ts';
import {
  FEET,
  figureShare,
  OwRenderer,
  PAINTED_AIR,
  PAINTED_BUILDING,
  PAINTED_FRAME,
  PLAYER_NAMES,
} from './render.ts';
import { OwAnimator } from './anim.ts';
import { isPainted } from '../art.ts';

/** In a match the Overworld is one half of the turn: the match owns state and the end-of-phase step. */
export type OwHost = {
  state: OwState;
  apply: (cmd: OwCommand) => OwApplyResult;
  /** Label for the end button ("To Hell →"). */
  endLabel: string;
  onChanged: (cmd: OwCommand, events: OwEvent[]) => void;
  /** Cinder's Pact of Embers (a match command): why it can't be done now (null if it can), and doing it. */
  pact?: { why: () => string | null; run: () => void };
  /** Can the person at this screen act now? (Not during the computer's or an opponent's turn.) */
  acting?: () => boolean;
  /** Whose eyes the board is seen through (camouflaged enemies are hidden from them). */
  viewer?: () => string | null;
};

/** Overworld input and HUD: selection, move/attack, build and train, previews and log. */
export class OwController {
  state: OwState;
  private readonly renderer: OwRenderer;
  private readonly host: OwHost | null;
  private selectedId: string | null = null;
  /** More units selected with the first (Shift+click, a dragged box, or "Select several"). */
  private group: string[] = [];
  /** "Select several" (for touch): taps add units, and a drag draws a box instead of panning. */
  multi = false;
  /** The selection box being dragged, in world coordinates. */
  private boxRect: { a: Vec; b: Vec } | null = null;
  /** Hovering open ground with several units selected: the spot each would go to. */
  private hoverSpots: Vec[] = [];
  private selectedBuildingId: string | null = null;
  private placing: string | null = null;
  /** Training a unit: chosen from a building or a mobile trainer, waiting for you to place it. */
  private training: { defId: string; from: 'building' | 'unit'; id: string } | null = null;
  /** A train button under the pointer: its unit's card shows in the inspect panel. */
  private hoverTrain: string | null = null;
  /** Choosing an enemy for a Siren to convert. */
  private converting = false;
  /** A Burn unit choosing a spot of ground to set alight. */
  private scorching = false;

  /** Fire burns friends too: say so when a Burn unit is about to light it beside your own units. */
  private warnFriendlyFire(s: OwState, sel: OwUnit, at: Vec | undefined) {
    if (!at || !unitDef(sel).keywords.includes('burn')) return;
    const n = friendsInFire(s, sel.owner, at, sel.id).length;
    if (n > 0)
      toast(`Careful: the fire will burn ${n === 1 ? 'one of your units' : `${n} of your units`} too.`);
  }
  /** The selected unit is choosing where to take to the water (embark) or come ashore (land). */
  private shoring: 'embark' | 'land' | null = null;
  /** The green spots on show: where to embark or land (none unless choosing). */
  greenSpots(): Vec[] {
    const s = this.state;
    if (!this.selectedId) return [];
    return this.shoring ? this.shoreSpots(s, this.selectedId) : [];
  }
  private shoreSpots(s: OwState, id: string): Vec[] {
    return this.shoring === 'embark' ? embarkSpots(s, id) : this.shoring === 'land' ? landSpots(s, id) : [];
  }
  private field: { key: string; field: CostField; outline: [Vec, Vec][] } | null = null;
  private hoverPoint: Vec | null = null;
  private hoverPath: PathResult | null = null;
  private hoverTargetId: string | null = null;
  private hoverApproach: Vec | null = null;
  private hoverOrder: PathResult | null = null;
  /** An enemy (unit or building) clicked with nothing of yours selected: its details are pinned. */
  private inspectId: string | null = null;
  /** Whatever unit or building is under the pointer, for the hover card. */
  private hoverInfoId: string | null = null;
  private pointer = { x: 0, y: 0 };
  private readonly anim = new OwAnimator();
  private readonly routes = new Map<string, PathResult | null>();
  private approachCache: { key: string; at: Vec | null } | null = null;
  private pendingTouch: Vec | null = null;
  private showThreats = false;
  private lastEvents: OwEvent[] = [];
  private movedFrom: Record<string, Vec> = {};
  private log: string[] = [];

  constructor(seed: string, renderer: OwRenderer, host: OwHost | null = null) {
    this.renderer = renderer;
    this.host = host;
    this.state = host ? host.state : newSkirmish({ seed });
    this.bindHud();
    // Settings that change the picture (team marks, motion) redraw at once.
    onSettings(() => this.update());
    this.renderer.anim = this.anim;
    // Shots leave from, and land on, a painted figure's chest rather than its feet.
    this.anim.chest = (u) => {
      const d = unitDef(u);
      if (!isPainted(u.defId) || d.air) return 0;
      return d.radius * (PAINTED_FRAME * figureShare(d.radius) * 0.6 - FEET);
    };
    this.anim.initFacing(this.state);
    const frame = () => {
      requestAnimationFrame(frame);
      if (document.body.dataset.mode !== 'skirmish') return;
      if (this.anim.busy()) {
        keepSmooth();
        this.redraw();
      }
      // Idle life (swaying, breathing) is off with "Reduce motion".
      if (idleMotion()) this.renderer.idle(performance.now() / 1000);
    };
    requestAnimationFrame(frame);
    window.addEventListener('pointermove', (e) => {
      this.pointer = { x: e.clientX, y: e.clientY };
      this.placeInspect();
    });
    this.update();
  }

  /** Details card for a unit or building id, with live HP and owner. */
  private cardFor(id: string, link = true): string | null {
    const s = this.state;
    const u = s.units[id];
    const owner = (o: string) => ({ owner: o, ownerName: PLAYER_NAMES[o] ?? o });
    if (u) return unitCard(unitDef(u), { hp: u.hp, movesLeft: u.movesLeft, ...owner(u.owner) }, link);
    const b = s.buildings[id];
    if (b) return buildingCard(buildingDef(b), { hp: b.hp, remaining: b.remaining, ...owner(b.owner) });
    return null;
  }

  /** Where the inspected enemy unit could get to on its next turn (full move). */
  private inspectOutline(): [Vec, Vec][] {
    const u = this.inspectId ? this.state.units[this.inspectId] : undefined;
    if (!u) return [];
    const key = `${this.state.version}:${u.id}`;
    if (this.inspectReach?.key !== key)
      this.inspectReach = { key, outline: reachOutline(unitCostField(this.state, u), unitDef(u).move) };
    return this.inspectReach.outline;
  }
  private inspectReach: { key: string; outline: [Vec, Vec][] } | null = null;

  /** The floating hover card follows the pointer, kept on screen. */
  private placeInspect() {
    const el = document.getElementById('ow-inspect');
    if (!el || el.hidden) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const x = this.pointer.x + 18 + w > innerWidth ? this.pointer.x - 18 - w : this.pointer.x + 18;
    const y = Math.min(Math.max(8, this.pointer.y - 20), innerHeight - h - 8);
    el.style.left = `${Math.max(8, x)}px`;
    el.style.top = `${y}px`;
  }

  newGame(seed: string) {
    this.state = newSkirmish({ seed });
    this.clearSelection();
    this.anim.clear();
    this.anim.initFacing(this.state);
    this.lastEvents = [];
    this.log = [];
    $('ow-gameover').hidden = true;
    $('ow-handoff').hidden = true;
    this.update();
  }

  /** Match mode: take a fresh state from the host (after Hell or the other player acted). */
  /** Point out what's about to happen (the computer's next move): the actor first, then its goal. */
  cue(pts: Vec[]) {
    this.anim.cue(pts);
    this.redraw();
  }

  /** Is something still animating (a walk, a shot, a death)? */
  get animating(): boolean {
    return this.anim.busy();
  }

  sync(state: OwState, events: OwEvent[] = []) {
    const before = this.state;
    this.state = state;
    this.anim.feed(events, before, state);
    this.anim.initFacing(state);
    if (events.length) {
      this.lastEvents = events;
      this.logEvents(events, before);
    }
    if (events.some((e) => e.t === 'turnStarted')) this.clearSelection();
    this.update();
  }

  private clearSelection() {
    this.selectedId = null;
    this.group = [];
    this.hoverSpots = [];
    this.inspectId = null;
    this.selectedBuildingId = null;
    this.training = null;
    this.scorching = false;
    this.shoring = null;
    this.placing = null;
    this.pendingTouch = null;
    this.hoverPath = null;
  }

  /** `keepGroup`: one of several orders to a group, so leave the selection as it is. */
  dispatch(cmd: OwCommand, keepGroup = false): DispatchResult {
    const before = this.state;
    const r = this.host ? this.host.apply(cmd) : applyOwCommand(before, cmd);
    if (!r.ok) {
      toast(r.error);
      return r;
    }
    this.state = r.state;
    this.anim.feed(r.events, before, r.state);
    this.anim.initFacing(r.state);
    this.lastEvents = r.events;
    this.movedFrom = Object.fromEntries([
      ...Object.values(before.units).map((u) => [u.id, u.pos] as const),
      ...Object.values(before.buildings).map((b) => [b.id, b.pos] as const),
    ]);
    this.logEvents(r.events, before);
    this.hoverPath = null;
    this.pendingTouch = null;
    this.placing = null;
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    if (cmd.type === 'endTurn') this.clearSelection();
    else if (keepGroup || this.group.length) {
      // A group stays selected (less anyone lost), to be sent on again or told to strike.
      const left = this.selection().map((u) => u.id);
      this.selectedId = left[0] ?? null;
      this.group = left.slice(1);
    } else if (!sel || (sel.movesLeft <= 0 && attackableTargets(this.state, sel).length === 0)) {
      this.selectedId = null;
    }
    if (cmd.type === 'endTurn') this.selectedBuildingId = null;
    this.update();
    if (this.host) this.host.onChanged(cmd, r.events);
    else if (this.state.status === 'ended') this.showGameOver();
    else if (cmd.type === 'endTurn') this.showHandoff();
    return { ok: true };
  }

  private logEvents(events: OwEvent[], before: OwState) {
    playOwEvents(events, before);
    // A group's orders make one line, not one per unit.
    const set = events.filter((e) => e.t === 'orderSet');
    if (set.length > 1) {
      const who = PLAYER_NAMES[this.state.activePlayer] ?? this.state.activePlayer;
      this.log.unshift(`${who} sends ${set.length} units together: they march at the end of each turn.`);
    }
    // Lava crust: one line when it forms (however many pieces), one when it sinks.
    const isCrust = (defId: string) => BUILDING_DEFS[defId]?.role === 'crust';
    const sank = new Set(events.flatMap((e) => (e.t === 'crustSank' ? [e.buildingId] : [])));
    const formed = events.find((e) => e.t === 'buildingFinished' && isCrust(e.defId));
    if (formed && formed.t === 'buildingFinished')
      this.log.unshift(
        `Lava crust hardens over the water behind ${PLAYER_NAMES[formed.owner] ?? formed.owner}'s Salamander.`,
      );
    if (sank.size) this.log.unshift('A lava crust cools and sinks.');
    for (const e of events) {
      if (set.length > 1 && e.t === 'orderSet') continue;
      if (e.t === 'buildingFinished' && isCrust(e.defId)) continue;
      if (e.t === 'buildingDestroyed' && sank.has(e.buildingId)) continue;
      const line = this.describe(e, before);
      if (line) this.log.unshift(line);
    }
    this.log = this.log.slice(0, 80);
  }

  private describe(e: OwEvent, before: OwState): string | null {
    const who = (p: string) => PLAYER_NAMES[p] ?? p;
    const name = (id: string) => {
      const u = before.units[id] ?? this.state.units[id];
      if (u) return `${who(u.owner)} ${unitDef(u).name}`;
      const b = before.buildings[id] ?? this.state.buildings[id];
      return b ? `${who(b.owner)} ${buildingDef(b).name}` : 'unit';
    };
    switch (e.t) {
      case 'attacked':
        return `${name(e.attackerId)} hits ${name(e.targetId)} for ${e.damage}${e.killed ? ', <b class="red">destroying it</b>' : ''}${
          e.retaliation
            ? `; takes ${e.retaliation} back${e.attackerKilled ? ' and <b class="red">dies</b>' : ''}`
            : ''
        }.`;
      case 'splashed':
        return `Splash hits ${name(e.unitId)} for ${e.damage}${e.killed ? ', <b class="red">destroying it</b>' : ''}.`;
      case 'buildStarted':
        return `${who(e.owner)} starts a ${BUILDING_DEFS[e.defId]?.name ?? e.defId} (−${e.cost} mana).`;
      case 'buildingFinished':
        return `${who(e.owner)}'s ${BUILDING_DEFS[e.defId]?.name ?? e.defId} is finished.`;
      case 'buildingDestroyed':
        return `<b class="red">${who(e.owner)}'s ${BUILDING_DEFS[e.defId]?.name ?? e.defId} is destroyed.</b>`;
      case 'trained':
        return `${name(e.unitId)} trained (−${e.cost} mana).`;
      case 'called': {
        const called = UNIT_DEFS[e.defId]?.name ?? e.defId;
        return `${name(e.trainerId)} calls up ${/^[aeiou]/i.test(called) ? 'an' : 'a'} ${called} (−${e.cost} mana).`;
      }
      case 'embarked':
        return `${name(e.unitId)} takes to the water${e.cost ? ` (−${e.cost} mana)` : ''}.`;
      case 'landed':
        return `${name(e.unitId)} comes ashore.`;
      case 'foraged':
        return `${name(e.unitId)} forages: +${e.food} Hell Food.`;
      case 'riteBegun':
        return `<b class="gold">${who(e.owner)} performs the Rite: a second Gate-Shade rises in Hell.</b>`;
      case 'riteBroken':
        return `<b class="red">${who(e.owner)}'s Rite is broken; the Gate-Shade fades.</b>`;
      case 'orderSet':
        return `${name(e.unitId)} has its orders: it will march at the end of each turn.`;
      case 'orderDone':
        return `${name(e.unitId)} reaches its flag.`;
      case 'demonRisen':
        return e.pact
          ? `<b class="red">${who(e.releasedBy)} makes the Pact of Embers: a demon claws up out of Hell, theirs to command for 3 turns.</b>`
          : `<b class="red">A gate has fallen: a demon breaks into the Overworld near ${who(e.releasedBy)}'s lands!</b>`;
      case 'demonFree':
        return `<b class="red">The Pact runs out: ${who(e.from)}'s demon breaks free and turns on everyone.</b>`;
      case 'demonSlain':
        return `<b class="gold">The demon is slain${e.lair ? ' and sinks back to where it started in Hell' : ''}.</b>`;
      case 'queued':
        return BUILDING_DEFS[e.defId]
          ? `${name(e.unitId)} sets off to build a ${BUILDING_DEFS[e.defId]!.name}; it starts the turn it arrives.`
          : `${name(e.unitId)} sets off; it will call up a ${UNIT_DEFS[e.defId]?.name ?? e.defId} when it gets there.`;
      case 'queueDropped':
        return `${name(e.unitId)} gives up on the ${BUILDING_DEFS[e.defId]?.name ?? UNIT_DEFS[e.defId]?.name ?? e.defId}: ${e.reason}.`;
      case 'orderBlocked':
        return `${name(e.unitId)} can't get any further toward its flag this turn.`;
      case 'riftClaimed':
        return `${who(e.owner)} claims a rift site.`;
      case 'claimBroken':
        return `${who(e.owner)} loses a rift claim.`;
      case 'drowned':
        return `<b class="red">${name(e.unitId)} is swept away as the bridge falls!</b>`;
      case 'healed':
        return `${name(e.unitId)} heals ${e.healed.length} unit${e.healed.length === 1 ? '' : 's'} (+${e.healed.reduce((t, h) => t + h.amount, 0)} HP).`;
      case 'converted':
        return `<b class="gold">${name(e.unitId)} converts ${name(e.targetId)}!</b>`;
      case 'scorched':
        return `${name(e.unitId)} hurls fire at the ground.`;
      case 'burnStarted':
        return `${who(e.owner)} sets the ground <b class="red">ablaze</b>.`;
      case 'burned':
        return `${name(e.unitId)} burns for ${e.damage}${e.killed ? ', <b class="red">and dies</b>' : ''}.`;
      case 'income':
        return `${who(e.player)} gets <b class="gold">+${e.amount}</b> mana from rifts.`;
      case 'turnStarted':
        return `<b>Turn ${e.turn}: ${who(e.player)}</b>`;
      case 'gameEnded':
        return `<b class="gold">${who(e.winner)} wins!</b>`;
      default:
        return null;
    }
  }

  /** Whose eyes the board is seen through. */
  get viewer(): string | null {
    return this.host?.viewer?.() ?? this.state.activePlayer;
  }

  unitAt(p: Vec): OwUnit | undefined {
    const hits = Object.values(this.state.units).filter((u) => {
      if (hiddenFrom(this.state, u, this.viewer)) return false;
      const r = unitDef(u).radius;
      if (dist(u.pos, p) <= r + 4) return true;
      if (!isPainted(u.defId)) return false;
      // A painted figure stands up out of its base (or, for fliers, hangs around it): the whole
      // figure is clickable, not just the base.
      const fig = figureShare(r);
      const dx = Math.abs(p.x - u.pos.x);
      if (unitDef(u).air) return dx <= r * 1.6 && Math.abs(p.y - u.pos.y) <= r * PAINTED_AIR * fig * 0.42;
      const top = u.pos.y + r * FEET - r * PAINTED_FRAME * fig;
      return dx <= r * 1.3 && p.y < u.pos.y && p.y >= top;
    });
    // Prefer fliers (drawn on top), then the closest.
    return hits.sort(
      (a, b) => Number(unitDef(b).air) - Number(unitDef(a).air) || dist(a.pos, p) - dist(b.pos, p),
    )[0];
  }

  buildingAt(p: Vec) {
    return Object.values(this.state.buildings).find((b) => {
      const r = buildingDef(b).radius;
      if (dist(b.pos, p) <= r + 2) return true;
      // A painted building also takes clicks on the part that rises above its footprint.
      const dy = p.y - b.pos.y;
      return (
        isPainted(b.defId) &&
        !b.span &&
        Math.abs(p.x - b.pos.x) <= r &&
        dy < 0 &&
        dy >= -r * (PAINTED_BUILDING * 0.9 - 0.6)
      );
    });
  }

  /**
   * A tap or click. With a mouse, a left-click (`button` 0) picks and a right-click (2) gives the
   * order: move, march or strike; a right-click also backs out of a pick-a-spot mode. A touch or
   * pen does both with one tap.
   */
  tap(p: Vec, pointerType: string, shift = false, button = 0) {
    const s = this.state;
    if (s.status !== 'playing') return;
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    const mouse = pointerType === 'mouse';
    const pick = !mouse || button !== 2;
    const order = !mouse || button === 2;
    if (!pick && (this.training || this.placing || this.shoring || this.scorching || this.converting)) {
      this.cancel();
      return;
    }
    if (this.training) {
      const t = this.trainPlace(p);
      if (t && !t.why) this.commitTrain(p);
      else toast(t?.why ?? 'pick a spot near the trainer');
      return;
    }
    if (sel && this.placing) {
      const plan = planBuild(s, sel.id, this.placing, p);
      if (plan.ok) this.dispatch({ type: 'build', unitId: sel.id, defId: this.placing, pos: p });
      else if (typeof canQueue(s, sel, this.placing, p) !== 'string')
        // Out of reach (or short of mana) this turn: walk there and build on arrival.
        this.dispatch({ type: 'queue', unitId: sel.id, defId: this.placing, pos: p });
      else
        toast(
          plan.error === 'too far from the builder' ? String(canQueue(s, sel, this.placing, p)) : plan.error,
        );
      return;
    }
    if (sel && this.shoring) {
      const mode = this.shoring;
      this.shoring = null;
      // Snap to the nearest green spot if the tap was close to one.
      const at = roundVec(p);
      const ok = mode === 'embark' ? canEmbark(s, sel.id, at) === null : canLand(s, sel.id, at) === null;
      const near = (mode === 'embark' ? embarkSpots(s, sel.id) : landSpots(s, sel.id)).reduce<Vec | null>(
        (best, q) => (!best || dist(q, p) < dist(best, p) ? q : best),
        null,
      );
      const to = ok ? at : near && dist(near, p) < 40 ? near : null;
      if (to) this.dispatch({ type: mode, unitId: sel.id, to });
      else {
        toast(
          mode === 'embark'
            ? 'Embark on a green spot: open water right beside the unit.'
            : 'Land on a green spot: solid ground right beside the boat.',
        );
        this.update();
      }
      return;
    }
    if (sel && this.scorching) {
      this.scorching = false;
      const why = canScorch(s, sel, p);
      if (why) {
        toast(`Can't set a fire there: ${why}.`);
        this.update();
      } else {
        this.warnFriendlyFire(s, sel, p);
        this.dispatch({ type: 'scorch', unitId: sel.id, pos: roundVec(p) });
      }
      return;
    }
    const hit = this.unitAt(p);
    if (sel && this.converting) {
      this.converting = false;
      if (hit && convertTargets(s, sel).some((o) => o.id === hit.id))
        this.dispatch({ type: 'convert', unitId: sel.id, targetId: hit.id });
      else {
        toast('Convert needs an enemy in range at 40% HP or less (not a Sovereign).');
        this.update();
      }
      return;
    }
    const hitB = hit ? undefined : this.buildingAt(p);
    const enemy =
      (hit && hit.owner !== s.activePlayer ? hit.id : null) ??
      (hitB && hitB.owner !== s.activePlayer ? hitB.id : null);
    // Shift+click (or "Select several"): add one of your units to the selection, or take it out.
    if (pick && (shift || this.multi) && hit && hit.owner === s.activePlayer) {
      this.toggleSelected(hit.id);
      return;
    }
    const many = this.selection();
    if (order && many.length > 1 && (enemy || mouse || (!hit && !hitB))) {
      this.tapGroup(many, p, enemy);
      return;
    }
    if (enemy && (mouse ? pick : !sel)) {
      // Nothing of yours selected (or a left-click): clicking an enemy shows its details.
      if (mouse) {
        this.selectedId = null;
        this.group = [];
      }
      this.inspectId = enemy === this.inspectId ? null : enemy;
      this.selectedBuildingId = null;
      this.update();
      return;
    }
    if (sel && enemy && order) {
      if (attackableTargets(s, sel).some((t) => t.id === enemy)) {
        this.warnFriendlyFire(s, sel, (s.units[enemy] ?? s.buildings[enemy])?.pos);
        this.dispatch({ type: 'attack', unitId: sel.id, targetId: enemy });
      } else if (this.approachFor(sel, enemy)) {
        // Out of range but reachable: move into range and strike, in one click.
        this.dispatch({ type: 'moveAttack', unitId: sel.id, targetId: enemy });
      } else
        toast(
          sel.hasAttacked
            ? 'Already attacked this turn.'
            : !canHit(unitDef(sel), targetOf(s, enemy)!.armor)
              ? "Can't hurt that."
              : (() => {
                  const tu = s.units[enemy];
                  return tu && camouflaged(s, tu)
                    ? `Camouflaged in the forest: get within ${CAMO_REVEAL} to attack it.`
                    : 'Out of reach this turn.';
                })(),
        );
      return;
    }
    if (pick && hit && hit.owner === s.activePlayer) {
      this.inspectId = null;
      this.selectedId = hit.id === this.selectedId && !this.group.length && !mouse ? null : hit.id;
      this.group = [];
      this.training = null;
      this.scorching = false;
      this.shoring = null;
      this.selectedBuildingId = null;
      this.pendingTouch = null;
      this.update();
      return;
    }
    if (pick && hitB && hitB.owner === s.activePlayer) {
      this.inspectId = null;
      this.selectedBuildingId = hitB.id === this.selectedBuildingId ? null : hitB.id;
      this.training = null;
      this.selectedId = null;
      this.update();
      return;
    }
    if (mouse && !order) {
      // A left-click on open ground drops the selection.
      this.clearSelection();
      this.inspectId = null;
      this.update();
      return;
    }
    if (mouse && !sel) return; // a right-click with nothing selected
    if (sel && (mouse || (!hit && !hitB))) {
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
      // Beyond this turn's reach: a standing order, walked at the end of each turn until it arrives.
      if (orderRoute(s, sel, p)) {
        if (pointerType === 'touch' && (!this.pendingTouch || dist(this.pendingTouch, p) > 20)) {
          this.pendingTouch = p;
          this.setHover(p, true);
          return;
        }
        this.dispatch({ type: 'order', unitId: sel.id, to: p });
        return;
      }
      if (sel.movesLeft > 0) {
        toast("Can't reach there.");
        return;
      }
    }
    this.clearSelection();
    this.update();
  }

  setHover(p: Vec | null, force = false) {
    if (this.pendingTouch && !force) return;
    this.hoverPoint = p;
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    const hit = p ? this.unitAt(p) : undefined;
    const hitB = p && !hit ? this.buildingAt(p) : undefined;
    const enemyId =
      hit && sel && hit.owner !== sel.owner
        ? hit.id
        : hitB && sel && hitB.owner !== sel.owner
          ? hitB.id
          : null;
    this.hoverTargetId = enemyId;
    this.hoverInfoId = hit?.id ?? hitB?.id ?? null;
    // Several selected: over open ground, show where each would go.
    const many = this.selection();
    if (many.length > 1) {
      this.hoverSpots = p && !hit && !hitB ? this.spotsFor(many, p) : [];
      this.hoverApproach = null;
      this.hoverOrder = null;
      this.hoverPath = null;
      this.update();
      return;
    }
    this.hoverSpots = [];
    // An enemy out of reach of a strike: preview the approach (move, then strike in one click).
    this.hoverApproach = sel && enemyId ? this.approachFor(sel, enemyId) : null;
    const inReach = (q: Vec) =>
      !!sel && sel.movesLeft > 0 && !!planMove(this.state, sel, q, this.fieldFor(sel)?.field);
    this.hoverOrder =
      sel && p && !hit && !hitB && !this.placing && !this.hoverApproach && !inReach(p)
        ? this.routeFor(sel, p)
        : null;
    this.hoverPath =
      sel && this.hoverApproach
        ? planMove(this.state, sel, this.hoverApproach, this.fieldFor(sel)?.field)
        : sel && p && !hit && !hitB && !this.placing && sel.movesLeft > 0
          ? planMove(this.state, sel, p, this.fieldFor(sel)?.field)
          : null;
    this.update();
  }

  /** Where a group sent to `to` would stand (cached per state version, group and target cell). */
  private spotsFor(units: OwUnit[], to: Vec): Vec[] {
    const key = `${this.state.version}:${units.map((u) => u.id).join(',')}:${Math.round(to.x / 10)},${Math.round(to.y / 10)}`;
    if (this.spotsCache?.key !== key) {
      const spots = formationSpots(this.state, units, roundVec(to));
      this.spotsCache = { key, spots: units.map((u) => spots.get(u.id)!).filter(Boolean) };
    }
    return this.spotsCache.spots;
  }
  private spotsCache: { key: string; spots: Vec[] } | null = null;

  /** A standing order's whole route (cached per state version, unit and target cell). */
  private routeFor(u: OwUnit, to: Vec): PathResult | null {
    const key = `${this.state.version}:${u.id}:${Math.round(to.x / 10)},${Math.round(to.y / 10)}`;
    let r = this.routes.get(key);
    if (r === undefined) {
      if (this.routes.size > 200) this.routes.clear();
      r = orderRoute(this.state, u, to);
      this.routes.set(key, r);
    }
    return r;
  }

  private approachFor(u: OwUnit, targetId: string): Vec | null {
    const key = `${this.state.version}:${u.id}:${targetId}`;
    if (this.approachCache?.key !== key) {
      const at = attackableTargets(this.state, u).some((t) => t.id === targetId)
        ? null
        : approachSpot(this.state, u, targetId, this.fieldFor(u).field);
      this.approachCache = { key, at };
    }
    return this.approachCache.at;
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

  startPlacing(defId: string) {
    const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
    if (!sel || buildableBy(this.state, sel).length === 0) return;
    this.placing = this.placing === defId ? null : defId;
    this.update();
  }

  /**
   * Pick a unit to train (from the selected building or mobile trainer). Then tap where it should
   * stand, inside the green ring; pick the same button again to put it on the first clear spot.
   */
  train(defId: string, from: 'building' | 'unit') {
    const id = from === 'building' ? this.selectedBuildingId : this.selectedId;
    if (!id) return;
    if (this.training?.defId === defId && this.training.id === id) {
      this.commitTrain(null);
      return;
    }
    this.placing = null;
    this.training = { defId, from, id };
    this.update();
  }

  /** Where the trainer is, how far out you may place, and why the spot at `p` won't do (or null). */
  private trainPlace(p: Vec | null): { center: Vec; reach: number; why: string | null } | null {
    const t = this.training;
    if (!t) return null;
    const s = this.state;
    const d = UNIT_DEFS[t.defId];
    const trainer = t.from === 'building' ? s.buildings[t.id] : s.units[t.id];
    if (!d || !trainer) return null;
    const inner =
      t.from === 'building' ? BUILDING_DEFS[trainer.defId]!.radius : unitDef(trainer as OwUnit).radius;
    const reach = inner + d.radius + PLACE_REACH;
    const why = p ? placeProblem(s, trainer.pos, inner, t.defId, p) : null;
    return { center: trainer.pos, reach, why };
  }

  private commitTrain(pos: Vec | null) {
    const t = this.training;
    if (!t) return;
    this.training = null;
    const at = pos ? { pos: roundVec(pos) } : {};
    if (t.from === 'building') this.dispatch({ type: 'train', buildingId: t.id, defId: t.defId, ...at });
    else this.dispatch({ type: 'trainFrom', unitId: t.id, defId: t.defId, ...at });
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
    this.group = [];
    this.selectedBuildingId = null;
    this.placing = null;
    this.update();
  }

  /** Every selected unit of the active player's: the first one, then the rest of the group. */
  private selection(): OwUnit[] {
    const s = this.state;
    return [this.selectedId, ...this.group]
      .map((id) => (id ? s.units[id] : undefined))
      .filter((u): u is OwUnit => !!u && u.owner === s.activePlayer);
  }

  /** Add one of your units to the selection, or take it out. */
  private toggleSelected(id: string) {
    const ids = this.selection().map((u) => u.id);
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    this.selectedId = next[0] ?? null;
    this.group = next.slice(1);
    this.selectedBuildingId = null;
    this.inspectId = null;
    this.placing = null;
    this.training = null;
    this.update();
  }

  /** A selection box dragged from `a` to `b` (world coordinates); `done` when it's let go. */
  box(a: Vec, b: Vec, done: boolean) {
    if (!done) {
      this.boxRect = { a, b };
      this.redraw();
      return;
    }
    this.boxRect = null;
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    if (x1 - x0 < 4 && y1 - y0 < 4) {
      this.update();
      return;
    }
    const s = this.state;
    const inside = Object.values(s.units)
      .filter(
        (u) =>
          u.owner === s.activePlayer &&
          u.pos.x >= x0 - unitDef(u).radius &&
          u.pos.x <= x1 + unitDef(u).radius &&
          u.pos.y >= y0 - unitDef(u).radius &&
          u.pos.y <= y1 + unitDef(u).radius,
      )
      .sort((p, q) => dist(p.pos, a) - dist(q.pos, a) || p.id.localeCompare(q.id));
    this.selectedId = inside[0]?.id ?? null;
    this.group = inside.slice(1).map((u) => u.id);
    this.selectedBuildingId = null;
    this.inspectId = null;
    this.placing = null;
    this.training = null;
    this.update();
  }

  /** Several units selected, and a tap: send them to open ground together, or at an enemy. */
  private tapGroup(units: OwUnit[], p: Vec, enemy: string | null): boolean {
    if (enemy) {
      // Everyone that can get at it strikes (in range already, or stepping up to it).
      let struck = 0;
      for (const u of units) {
        const now = this.state.units[u.id];
        if (!now || now.hasAttacked || !(this.state.units[enemy] ?? this.state.buildings[enemy])) continue;
        const inRange = attackableTargets(this.state, now).some((t) => t.id === enemy);
        const cmd: OwCommand | null = inRange
          ? { type: 'attack', unitId: now.id, targetId: enemy }
          : this.approachFor(now, enemy)
            ? { type: 'moveAttack', unitId: now.id, targetId: enemy }
            : null;
        if (cmd && this.dispatch(cmd, true).ok) struck++;
      }
      if (!struck) toast('None of them can get at that this turn.');
      this.update();
      return true;
    }
    const r = this.dispatch({ type: 'groupOrder', unitIds: units.map((u) => u.id), to: roundVec(p) }, true);
    if (!r.ok) toast("They can't get there.");
    return true;
  }

  cancel() {
    if (this.training) this.training = null;
    else if (this.converting) this.converting = false;
    else if (this.scorching) this.scorching = false;
    else if (this.shoring) this.shoring = null;
    else if (this.placing) this.placing = null;
    else if (this.group.length) this.group = [];
    else this.clearSelection();
    this.update();
  }

  private ghost(sel: OwUnit | undefined) {
    if (!sel || !this.placing || !this.hoverPoint) return null;
    const plan = planBuild(this.state, sel.id, this.placing, this.hoverPoint);
    const queued = plan.ok ? null : canQueue(this.state, sel, this.placing, this.hoverPoint);
    const span = plan.ok ? plan.span : planBridge(this.state.map, this.hoverPoint);
    const snapped = plan.ok ? plan.pos : queued && typeof queued !== 'string' ? queued.pos : this.hoverPoint;
    return {
      defId: this.placing,
      pos: snapped,
      ok: plan.ok,
      queue: !!queued && typeof queued !== 'string',
      ...(span && BUILDING_DEFS[this.placing]?.bridge ? { span } : {}),
    };
  }

  private placeUnitUi() {
    const t = this.training;
    const pl = this.trainPlace(this.hoverPoint);
    if (!t || !pl) return null;
    return { center: pl.center, reach: pl.reach, defId: t.defId, pos: this.hoverPoint, ok: !pl.why };
  }

  update() {
    this.redraw();
    this.renderHud(this.selectedId ? this.state.units[this.selectedId] : undefined);
    this.renderInspect();
  }

  /** Redraw the map only (every frame while something animates). */
  private redraw() {
    const s = this.state;
    const sel = this.selectedId ? s.units[this.selectedId] : undefined;
    const f = sel && !this.placing ? this.fieldFor(sel) : null;
    this.renderer.render(s, {
      selectedId: this.selectedId,
      groupIds: this.group,
      groupSpots: this.hoverSpots,
      selectBox: this.boxRect,
      selectedBuildingId: this.selectedBuildingId,
      ghost: this.ghost(sel),
      placeUnit: this.placeUnitUi(),
      scorchAt:
        this.scorching && sel && this.hoverPoint
          ? { pos: this.hoverPoint, ok: canScorch(s, sel, this.hoverPoint) === null }
          : null,
      outline: f?.outline ?? [],
      attackable: sel ? attackableTargets(s, sel).map((u) => u.id) : [],
      hoverPath: this.hoverPath,
      hoverPoint: this.hoverPoint,
      hoverTargetId: this.hoverTargetId,
      inspectId: this.inspectId,
      inspectOutline: this.inspectOutline(),
      hoverApproach: this.hoverApproach,
      hoverOrder: this.hoverOrder,
      queuedSites: Object.values(this.state.units)
        .filter((u) => u.owner === this.state.activePlayer && u.queued)
        .map((u) => ({
          defId: u.queued!.defId,
          pos: u.queued!.pos,
          building: !!BUILDING_DEFS[u.queued!.defId],
        })),
      orders: Object.values(this.state.units)
        .filter((u) => u.owner === this.state.activePlayer && u.order)
        .map((u) => ({ unitId: u.id, path: this.routeFor(u, u.order!)?.path ?? [u.pos, u.order!] })),
      showThreats: this.showThreats,
      viewer: this.viewer,
      unloadSpots: this.greenSpots(),
      lastEvents: this.lastEvents,
      movedFrom: this.movedFrom,
    });
  }

  private renderInspect() {
    const el = document.getElementById('ow-inspect');
    if (!el) return;
    // Hover card: any unit or building under the pointer, except what's already in the panel.
    const id =
      this.hoverInfoId &&
      this.hoverInfoId !== this.selectedId &&
      this.hoverInfoId !== this.selectedBuildingId &&
      this.hoverInfoId !== this.inspectId
        ? this.hoverInfoId
        : null;
    const trainCard = this.hoverTrain ?? this.training?.defId;
    const hint =
      this.training && !this.hoverTrain
        ? '<p class="muted small">Tap inside the green ring to place it, or pick its button again for the first clear spot. Esc cancels.</p>'
        : '';
    const html = trainCard
      ? unitCard(UNIT_DEFS[trainCard]!, undefined, false) + hint
      : id && !this.placing
        ? this.cardFor(id, false)
        : null;
    el.hidden = !html;
    if (html && el.dataset.html !== html) {
      el.innerHTML = html;
      el.dataset.html = html;
    }
    this.placeInspect();
  }

  private renderHud(sel: OwUnit | undefined) {
    const s = this.state;
    const me = s.activePlayer;
    const player = PLAYER_NAMES[me] ?? me;
    $('ow-turn').textContent = String(s.turn);
    const who = $('ow-player');
    who.textContent = player;
    who.dataset.player = me;
    $('ow-mana').textContent = String(s.mana[me] ?? 0);
    const count = (p: string) => Object.values(s.units).filter((u) => u.owner === p).length;
    $('ow-armies').textContent = s.playerOrder.map((p) => `${PLAYER_NAMES[p] ?? p} ${count(p)}`).join(' · ');
    $<HTMLButtonElement>('ow-threats').setAttribute('aria-pressed', String(this.showThreats));
    $<HTMLButtonElement>('ow-multi').setAttribute('aria-pressed', String(this.multi));
    const end = $<HTMLButtonElement>('ow-end');
    end.disabled = s.status !== 'playing';
    end.textContent = this.host?.endLabel ?? 'End turn';
    const info = $('ow-selection');
    const actions = $('ow-actions');
    const b = this.selectedBuildingId ? s.buildings[this.selectedBuildingId] : undefined;
    const mana = s.mana[me] ?? 0;
    let buttons = '';
    const inspected = this.inspectId ? this.cardFor(this.inspectId) : null;
    if (this.inspectId && !inspected) this.inspectId = null;
    const many = this.selection();
    if (many.length > 1) {
      const kinds = new Map<string, number>();
      for (const u of many) kinds.set(unitDef(u).name, (kinds.get(unitDef(u).name) ?? 0) + 1);
      const list = [...kinds].map(([n, k]) => (k > 1 ? `${k} ${n}` : n)).join(', ');
      info.innerHTML = `<b>${many.length} units</b> · ${esc(list)}<br><span class="muted">Right-click (or tap) open ground to send them together (they keep their shape and walk at the slowest one's pace, taking to the water if they must), or an enemy for all who can reach it to strike. Esc to drop the extras.</span>`;
      if (many.some((u) => u.order || u.queued))
        buttons += `<button type="button" data-act="cancel-orders" title="Stop them all walking to their flags">Cancel orders</button>`;
    } else if (inspected && !sel && !b) {
      info.innerHTML = inspected;
    } else if (sel) {
      const d = unitDef(sel);
      const kws = [...d.keywords.map((k) => KEYWORD_TEXT[k] ?? k), ...terrainTraits(d)].join(' · ');
      info.innerHTML = `<b>${d.name}</b> · HP ${sel.hp}/${d.hp} · move ${Math.round(sel.movesLeft)}/${d.move} · range ${d.range} · attack ${d.attack} ${d.attackType} vs ${d.armor} armor${
        sel.hasAttacked ? ' · <span class="muted">acted</span>' : ''
      }${
        !d.air && forestGuardAt(s, sel.owner, sel.pos) > 0
          ? ` · <span class="good" title="Thornwild in the woods: each hit does ${forestGuardAt(s, sel.owner, sel.pos)} less (never below 1)">woods −${forestGuardAt(s, sel.owner, sel.pos)} dmg</span>`
          : ''
      }<br><span class="muted">${this.scorching ? 'Set fire: tap open ground inside the dashed ring. It burns your own ground units too. Esc to cancel.' : this.converting ? 'Convert: tap a badly wounded enemy in range. Esc to cancel.' : this.shoring === 'embark' ? `Embark (${embarkCostOf(d) ? `${embarkCostOf(d)} mana` : 'free'}): tap a green spot on the water. Esc to cancel.` : this.shoring === 'land' ? 'Land: tap a green spot on the shore. Esc to cancel.' : this.placing ? `Placing ${BUILDING_DEFS[this.placing]?.name}: tap a green spot near the builder, or a gold one farther off to walk there and build on arrival. Esc to cancel.` : `${esc(d.blurb)}${kws ? ` ${kws}.` : ''}`} <a class="small-link" href="${import.meta.env.BASE_URL}?mode=codex#${d.id}" target="_blank" rel="noopener">Encyclopedia</a></span>`;
      if ((d.trains ?? []).length > 0) {
        buttons += (d.trains ?? [])
          .map((id) => {
            const ud = UNIT_DEFS[id]!;
            // Walking somewhere? Then the button queues the call-up for when it arrives.
            if (sel.order && !sel.queued)
              return `<button type="button" data-call-at="${id}" title="Call up a ${ud.name} when it reaches its flag">${ud.name} at flag <span class="cost">${calledCost(id)}</span></button>`;
            const why = canTrainFrom(s, sel.id, id);
            return `<button type="button" data-call="${id}" aria-pressed="${this.training?.defId === id}" ${why ? `disabled title="${why}"` : `title="${ud.blurb}"`}>${ud.name} <span class="cost">${calledCost(id)}</span></button>`;
          })
          .join('');
      }
      // Take to the water (from on your bridge, or any shore for Thornwild), or come ashore again.
      if (sel.embarked) {
        const spots = landSpots(s, sel.id);
        buttons += `<button type="button" data-act="land" aria-pressed="${this.shoring === 'land'}" ${spots.length ? 'title="Come ashore on land beside the boat (ends its move; it can still attack)"' : 'disabled title="No room to land within reach: sail up to a shore"'}>Land</button>`;
      } else {
        const why = canEmbark(s, sel.id);
        const spots = why ? [] : embarkSpots(s, sel.id);
        // Shown (greyed out, with the reason) for any unit that could embark somewhere.
        if (!why || !/can't embark|not your unit|already afloat/.test(why))
          buttons += `<button type="button" data-act="embark" aria-pressed="${this.shoring === 'embark'}" ${spots.length ? `title="Take to the water in a boat: sail, fight from the water and land on any shore (ends its move; it can still attack)"` : `disabled title="${why ?? 'No open water within reach'}"`}>Embark <span class="cost">${embarkCostOf(d)}</span></button>`;
      }
      if (sel.queued) {
        const q = sel.queued;
        const bd = BUILDING_DEFS[q.defId];
        const cost = bd ? bd.cost : calledCost(q.defId);
        const what = bd ? `build a ${bd.name}` : `call up a ${UNIT_DEFS[q.defId]?.name ?? q.defId}`;
        info.innerHTML += `<br><span class="gold">Queued: ${what}${mana < cost ? ` · waiting for ${cost} mana` : sel.order ? ' · on the way' : ''}</span>`;
      }
      if (sel.order || sel.queued) {
        buttons += `<button type="button" data-act="cancel-order" title="Stop walking to the flag and drop any queued job">${sel.queued ? 'Cancel job' : 'Cancel order'}</button>`;
      }
      if (d.keywords.includes('forage')) {
        buttons += `<button type="button" data-act="forage" ${canForage(s, sel) ? 'title="+0.5 Hell Food this turn"' : 'disabled title="Stand in a forest, before acting"'}>Forage</button>`;
      }
      if (d.keywords.includes('rite')) {
        const plan = planRite(s, sel);
        buttons += `<button type="button" data-act="rite" ${plan.ok ? `title="Raise a second Gate-Shade in Hell (${RITE_COST} mana)"` : `disabled title="${plan.error}"`}>Rite <span class="cost">${RITE_COST}</span></button>`;
      }
      if (d.keywords.includes('heal')) {
        const n = healTargets(s, sel).length;
        buttons += `<button type="button" data-act="heal" ${n === 0 ? 'disabled title="Nobody wounded nearby, or already acted"' : `title="Heal ${n} wounded friend${n === 1 ? '' : 's'} nearby (+${HEAL_AMOUNT} HP)"`}>Heal${n ? ` (${n})` : ''}</button>`;
      }
      if (d.keywords.includes('burn')) {
        const ok = canActOw(s, sel) && !sel.hasAttacked;
        buttons += `<button type="button" data-act="scorch" aria-pressed="${this.scorching}" ${ok ? 'title="Set a patch of ground alight (uses its attack and ends its move). Fire lasts two turns and burns every ground unit in it, yours too; it does double to Treewalkers and bridges."' : 'disabled title="Already attacked this turn"'}>Set fire</button>`;
      }
      if (d.keywords.includes('convert')) {
        const n = convertTargets(s, sel).length;
        buttons += `<button type="button" data-act="convert" aria-pressed="${this.converting}" ${n === 0 ? 'disabled title="No enemy in range at 40% HP or less"' : 'title="Choose a badly wounded enemy to take over"'}>Convert${n ? ` (${n})` : ''}</button>`;
      }
      if (this.host && sel.owner === me) {
        buttons += buildableBy(s, sel)
          .map((bd) => {
            const cost = buildCost(bd);
            const label = bd.role === 'hall' ? `Rebuild ${bd.name}` : bd.name;
            const title =
              bd.role === 'hall'
                ? `Your Hall is gone: raise it again here (${HALL_REBUILD.turns} turns).`
                : bd.blurb;
            return `<button type="button" data-build="${bd.id}" aria-pressed="${this.placing === bd.id}" ${mana < cost || sel.hasAttacked ? 'disabled' : ''} title="${title}">${label} <span class="cost">${cost}</span></button>`;
          })
          .join('');
      }
    } else if (b) {
      const d = buildingDef(b);
      info.innerHTML = `<b>${d.name}</b> · HP ${b.hp}/${d.hp}${b.remaining > 0 ? ` · <span class="gold">finished in ${b.remaining} turn${b.remaining === 1 ? '' : 's'}</span>` : ''}${
        b.trainedThisTurn ? ' · <span class="muted">trained this turn</span>' : ''
      }<br><span class="muted">${d.blurb}</span>`;
      buttons = d.trains
        .map((id) => {
          const u = UNIT_DEFS[id]!;
          const why = canTrain(s, b.id, id);
          return `<button type="button" data-train="${id}" aria-pressed="${this.training?.defId === id}" ${why ? `disabled title="${why}"` : `title="${u.blurb}"`}>${u.name}${u.batch ? ` ×${u.batch}` : ''} <span class="cost">${trainPrice(id)}</span></button>`;
        })
        .join('');
      if (d.anchor && b.owner === me && this.host?.pact && factionOf(s.factions?.[me]).pact) {
        const why = this.host.pact.why();
        buttons += `<button type="button" data-act="pact" ${why ? `disabled title="${esc(why)}"` : 'title="Drag the demon nearest your gate up out of Hell to this Anchor. You command it for 3 turns; then it breaks free."'}>Pact of Embers <span class="cost">${PACT_COST}</span></button>`;
      }
    } else {
      info.textContent = this.host
        ? `${player}: move and fight, build with your Builder, train at buildings. Then go to Hell to gather mana.`
        : `${player}: click one of your units, then right-click where it goes (on touch, tap both). Blue outline = how far it can go, dashed gold ring = attack range.`;
    }
    if (actions.dataset.html !== buttons) {
      actions.innerHTML = buttons;
      actions.dataset.html = buttons;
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
    $('ow-multi').addEventListener('click', () => {
      this.multi = !this.multi;
      this.update();
    });
    // Hovering a train button shows that unit's stats.
    $('ow-actions').addEventListener('pointerover', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      const id = btn?.dataset.train ?? btn?.dataset.call ?? null;
      if (id !== this.hoverTrain) {
        this.hoverTrain = id;
        this.renderInspect();
      }
    });
    $('ow-actions').addEventListener('pointerleave', () => {
      this.hoverTrain = null;
      this.renderInspect();
    });
    $('ow-actions').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (!btn) return;
      if (btn.dataset.build) this.startPlacing(btn.dataset.build);
      if (btn.dataset.train) this.train(btn.dataset.train, 'building');
      const sel = this.selectedId ? this.state.units[this.selectedId] : undefined;
      if (btn.dataset.act === 'heal' && sel) this.dispatch({ type: 'heal', unitId: sel.id });
      if (btn.dataset.act === 'forage' && sel) this.dispatch({ type: 'forage', unitId: sel.id });
      if (btn.dataset.act === 'cancel-order' && sel) this.dispatch({ type: 'cancelOrder', unitId: sel.id });
      if (btn.dataset.act === 'cancel-orders')
        for (const u of this.selection())
          if (u.order || u.queued) this.dispatch({ type: 'cancelOrder', unitId: u.id }, true);
      if (btn.dataset.act === 'rite' && sel) this.dispatch({ type: 'rite', unitId: sel.id });
      if (btn.dataset.act === 'pact') this.host?.pact?.run();
      if (btn.dataset.call && sel) this.train(btn.dataset.call, 'unit');
      if (btn.dataset.callAt && sel?.order)
        this.dispatch({ type: 'queue', unitId: sel.id, defId: btn.dataset.callAt, pos: sel.order });
      if ((btn.dataset.act === 'embark' || btn.dataset.act === 'land') && sel) {
        this.shoring = this.shoring === btn.dataset.act ? null : btn.dataset.act;
        this.update();
      }
      if (btn.dataset.act === 'scorch' && sel) {
        this.scorching = !this.scorching;
        this.update();
      }
      if (btn.dataset.act === 'convert' && sel) {
        this.converting = !this.converting;
        this.update();
      }
    });
    if (!this.host) {
      $('ow-handoff-go').addEventListener('click', () => ($('ow-handoff').hidden = true));
      $('ow-again').addEventListener('click', () => this.newGame(`${this.state.seed}+`));
    }
    window.addEventListener('keydown', (e) => {
      if (document.body.dataset.mode !== 'skirmish') return;
      if (this.host?.acting && !this.host.acting()) return;
      if (!$('ow-handoff').hidden) {
        if (e.key === 'Enter' || e.key === ' ') $('ow-handoff-go').click();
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
