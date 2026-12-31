/**
 * Tutorials: a short scripted lesson over a real game. A panel shows one step at a time and
 * moves on by itself once the game state shows the step is done (or on Next, for steps that
 * just explain). One lesson per world: Hell (on the sandbox) and the Overworld (a match against
 * a computer that only passes).
 */
import {
  addOwUnit,
  approachSpot,
  attackableTargets,
  dist,
  FACTIONS,
  newMatch,
  wellAt,
  type HellState,
  type MatchState,
  type OwUnit,
} from '@mana/engine';
import tutorImg from './assets/tutor-demon.webp';
import veteranImg from './assets/tutor-veteran.webp';

/** The guide: a demon who knows Hell well (the tutorials and the demon tutor). */
export const TUTOR_IMG = tutorImg;

/** Who leads a tutorial: Hell's demon, or a Skyhold veteran up top. */
export type Guide = { img: string; alt: string };
const DEMON_GUIDE: Guide = {
  img: tutorImg,
  alt: 'Your guide, a horned demon with a lantern of mana crystals',
};
const VETERAN_GUIDE: Guide = {
  img: veteranImg,
  alt: 'Your guide, a grey-bearded Skyhold veteran in plate, helmet under his arm',
};

export type TutorialStep<S> = {
  title: string;
  /** HTML allowed (bold, kbd). */
  text: string;
  /** Done when this holds; without it the step waits for Next. */
  done?: (s: S) => boolean;
};

export type Tutorial<S> = {
  id: string;
  name: string;
  guide: Guide;
  steps: TutorialStep<S>[];
  /** The next part, offered at the end instead of the way back to the menu. */
  next?: { label: string; href: string };
};

const mine = (owner: string) => (u: { owner: string }) => u.owner === owner;

/** The Hell lesson, on a fixed seed so every player sees the same board. */
export const HELL_TUTORIAL_SEED = 'tutorial';
export const HELL_TUTORIAL: Tutorial<HellState> = {
  id: 'hell',
  name: 'Tutorial, part 1 of 2: Hell',
  next: { label: 'Part 2: the Overworld →', href: './?mode=match&tutorial=overworld' },
  guide: DEMON_GUIDE,
  steps: [
    {
      title: 'Welcome to Hell',
      text: 'Mana comes only from here. You have <b>15 turns</b> to harvest as much as you can from the wells (the crystals; the number is mana per turn) without your units being eaten. Demons hunt whatever smells strongest.',
    },
    {
      title: 'Spawn a Delver',
      text: 'Delvers harvest. Press <b>Delver</b> at the bottom, then tap a green hex next to your gate.',
      done: (s) => Object.values(s.units).some((u) => u.owner === 'p1' && u.kind === 'delver'),
    },
    {
      title: 'End your turn',
      text: 'A unit that has just arrived acts next turn. Press <b>End turn</b>. Then the demons move: watch them.',
      done: (s) => s.turn >= 2,
    },
    {
      title: 'Claim a well',
      text: 'Tap your Delver, then tap a highlighted hex with a well on it. A Delver on a well harvests it at the end of each turn. Bigger wells pay more, but smell stronger to demons.',
      done: (s) =>
        Object.values(s.units).some((u) => u.owner === 'p1' && u.kind === 'delver' && !!wellAt(s, u.hex)),
    },
    {
      title: 'Read the demons',
      text: "Demons <b>move or strike</b>, never both. <b>Red hexes</b> are where a demon strikes next phase: get out of them. <b>Orange</b> is where it will end up beside, so it can strike there the turn after. A unit that stands still (and isn't harvesting) leaves no scent. A dotted red line is a demon's <b>gaze</b>: what it is going for, and how strong the pull is. Hover over a demon (or tap it) and the panel explains exactly why.",
    },
    {
      title: 'Harvest',
      text: 'Press <b>End turn</b> to harvest. The mana counter goes up.',
      done: (s) => (s.players.p1?.mana ?? 0) > 0,
    },
    {
      title: 'Wardens and Heat',
      text: "A <b>Warden</b> can strike enemy units and demons' spawn. Fights leave <b>Heat</b> (glowing embers), which draws demons; a Delver that harvests too long fouls its well with <b>Sin</b> (a violet glow) until a larva hatches. Move on before it does.",
    },
    {
      title: 'You know Hell',
      text: 'Next, part 2: the Overworld, where you fight, build and spend the mana. Or play on here to turn 15 for a score.',
    },
  ],
};

/**
 * The Overworld lesson: a match as Skyhold against a Cinder Throne that only passes, with an enemy
 * soldier waiting where the Spearman and the Longbow can both strike it this turn. No Hell: turns
 * just end (Hell has its own part), so the lesson is the Overworld alone.
 */
export function newOverworldTutorial(): MatchState {
  const s = newMatch({ seed: 'tutorial', factions: { p1: 'concord', p2: 'cinder' } });
  s.battle = true;
  // Mana to practise building and training with (a real game starts with an army and little else).
  s.ow.mana.p1 = 15;
  const mineUnits = Object.values(s.ow.units).filter(mine('p1'));
  const spear = mineUnits.find((u) => u.defId === 'sky-spearman');
  const bow = mineUnits.find((u) => u.defId === 'sky-longbow');
  const foeSov = Object.values(s.ow.units).find(
    (u) => u.owner === 'p2' && FACTIONS.cinder?.units[u.defId]?.sovereign,
  );
  const grunt = Object.entries(FACTIONS.cinder?.units ?? {})
    .filter(([, d]) => !d.sovereign && !d.builder && !d.air && (d.domain ?? 'ground') === 'ground')
    .sort(([, a], [, b]) => a.cost - b.cost)[0]?.[0];
  if (!spear || !bow || !foeSov || !grunt) return s;
  // Out in front of the two, toward the enemy: the farthest spot both can still reach and strike.
  const mid = { x: (spear.pos.x + bow.pos.x) / 2, y: (spear.pos.y + bow.pos.y) / 2 };
  const len = dist(mid, foeSov.pos);
  const dir = { x: (foeSov.pos.x - mid.x) / len, y: (foeSov.pos.y - mid.y) / len };
  for (let d = 320; d >= 80; d -= 20)
    for (const side of [0, 40, -40, 80, -80]) {
      const pos = { x: mid.x + dir.x * d - dir.y * side, y: mid.y + dir.y * d + dir.x * side };
      const g = addOwUnit(s.ow, 'p2', grunt, pos);
      const reach = (u: OwUnit) =>
        attackableTargets(s.ow, u).some((t) => t.id === g.id) || approachSpot(s.ow, u, g.id) !== null;
      if (reach(spear) && reach(bow)) return s;
      delete s.ow.units[g.id];
    }
  return s;
}

const foeHp = (s: MatchState) =>
  Object.values(s.ow.units)
    .filter((u: OwUnit) => u.owner === 'p2')
    .reduce((t, u) => t + u.hp, 0);

export function overworldTutorial(start: MatchState): Tutorial<MatchState> {
  const units0 = Object.values(start.ow.units).filter(mine('p1')).length;
  const buildings0 = Object.values(start.ow.buildings).filter(mine('p1')).length;
  const foe0 = foeHp(start);
  return {
    id: 'overworld',
    name: 'Tutorial, part 2 of 2: the Overworld',
    guide: VETERAN_GUIDE,
    steps: [
      {
        title: 'Welcome to the Overworld',
        text: 'This is where armies fight. You play <b>Skyhold</b> (Blue). Win by killing the enemy <b>Sovereign</b>. Your opponent here only passes, so take your time. Drag to pan; scroll or pinch to zoom.',
      },
      {
        title: 'Strike first',
        text: "An enemy soldier waits ahead of your army, in reach of your <b>Spearman</b> and your <b>Longbow</b>. Click either one, then right-click the enemy (on touch, tap both): it walks up and attacks. Moving and attacking both use up a unit's turn.",
        done: (s) => foeHp(s) < foe0,
      },
      {
        title: 'Build',
        text: 'Tap your <b>Builder</b>, pick a building, then tap a spot on the map. Buildings cost mana and train new units. (Granaries need a lake and a forest nearby.)',
        done: (s) => Object.values(s.ow.buildings).filter(mine('p1')).length > buildings0,
      },
      {
        title: 'Train',
        text: 'Tap your <b>Hall</b> (or a finished building), roll over a unit to see its stats, pick it, then tap where it should stand.',
        done: (s) => Object.values(s.ow.units).filter(mine('p1')).length > units0,
      },
      {
        title: 'Rifts and the Anchor',
        text: 'The glowing <b>rift stone</b> in the middle gives no mana (all mana comes from Hell), but whoever holds it can build a <b>Rift Anchor</b> there: a second gate in Hell, closer to the deep wells. Thornwild performs a Rite there instead. See the Encyclopedia for every faction. Press <b>End turn</b> when your units are done; in a real game the turn goes on to Hell.',
      },
      {
        title: 'You know the Overworld',
        text: 'Finish off this opponent, or go back to the menu to start a real match against the computer.',
      },
    ],
  };
}

/** Runs a tutorial in the #tutorial panel, checking the state a few times a second. */
export function runTutorial<S>(t: Tutorial<S>, state: () => S): void {
  const panel = document.getElementById('tutorial');
  if (!panel) return;
  panel.hidden = false;
  let i = 0;
  const show = () => {
    const step = t.steps[i]!;
    const last = i === t.steps.length - 1;
    panel.innerHTML = `
      <img class="tutorial-guide" src="${t.guide.img}" alt="${t.guide.alt}" />
      <div class="tutorial-body">
      <div class="tutorial-head"><span class="tag">${t.name}</span> <span class="muted">${i + 1} / ${t.steps.length}</span>
      <button type="button" class="small-link tutorial-close" aria-label="Close the tutorial">×</button></div>
      <h3>${step.title}</h3>
      <p>${step.text}</p>
      <div class="tutorial-foot">
        ${i > 0 ? '<button type="button" class="small tutorial-back">Back</button>' : ''}
        ${
          step.done
            ? '<span class="muted tutorial-wait">Do it on the board to go on</span> <button type="button" class="small tutorial-skip">Skip</button>'
            : last
              ? t.next
                ? `<a class="button-link primary small tutorial-continue" href="${t.next.href}">${t.next.label}</a> <a class="small-link" href="./">Menu</a>`
                : '<a class="small-link" href="./">Back to the menu</a>'
              : '<button type="button" class="primary small tutorial-next">Next</button>'
        }
      </div>
      </div>`;
    panel.querySelector('.tutorial-next')?.addEventListener('click', () => go(i + 1));
    panel.querySelector('.tutorial-skip')?.addEventListener('click', () => go(i + 1));
    panel.querySelector('.tutorial-back')?.addEventListener('click', () => go(i - 1));
    panel.querySelector('.tutorial-close')?.addEventListener('click', () => {
      panel.hidden = true;
      clearInterval(timer);
    });
    panel.dataset.step = String(i);
  };
  const go = (n: number) => {
    i = Math.max(0, Math.min(t.steps.length - 1, n));
    show();
  };
  const timer = setInterval(() => {
    const step = t.steps[i];
    if (step?.done?.(state())) go(i + 1);
  }, 300);
  show();
}
