import {
  type ArmorType,
  type AttackType,
  type BuildingDef,
  DAMAGE_TABLE,
  DEFAULT_HELL_TUNING,
  type FactionDef,
  FACTIONS,
  PLAYABLE_FACTIONS,
  RETALIATION_FACTOR,
  type UnitDef,
} from '@mana/engine';
import { artUrl } from './art.ts';

/**
 * The encyclopedia (?mode=codex): every faction's units and buildings, straight from the faction
 * data, so it can't drift from the game. The same unit card is used in-game for any unit you
 * select or hover, yours or the enemy's.
 */

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const KEYWORD_TEXT: Record<string, string> = {
  dash: 'Dash: can attack, then keep moving',
  escape: 'Escape: after attacking, gets a fresh half move',
  fortify: 'Fortify: takes less damage if it held still last turn',
  stiff: 'Stiff: never strikes back',
  swarm: 'Swarm: strikes back at it deal at most 1',
  splash: 'Splash: half damage to enemies near the target',
  persist: 'Persist: attacks again after a kill',
  ambush: 'Ambush: its attacks never draw retaliation',
  camouflage:
    'Camouflage: in a forest, only enemies within 80 can attack it, and its attacks draw no retaliation',
  forage: 'Forage: in a forest, spend its action for +0.5 Hell Food',
  rite: 'Rite: on a claimed rift site, raise a second Gate-Shade in Hell',
  heal: 'Heal: an action that restores HP to wounded friends nearby',
  convert: 'Convert: an action that takes over a badly wounded enemy',
  burn: 'Burn: leaves the ground on fire for two turns (any ground unit walking through it or ending a turn inside takes damage once a turn, your own too). Can also attack open ground to set it alight ("Set fire"). Fire does double to flammable things',
  flammable: 'Flammable: fire (Burn attacks and burning ground) does double damage to it',
};

const ARMOR_TEXT: Record<ArmorType, string> = {
  light: 'light',
  heavy: 'heavy',
  air: 'air (flying)',
  structure: 'buildings',
};

const ATTACK_TEXT: Record<AttackType, string> = {
  melee: 'melee',
  ranged: 'ranged',
  siege: 'siege',
  magic: 'magic',
  antiair: 'anti-air',
};

const sprite = (id: string) => {
  const url = artUrl(id);
  return url ? `<img class="sprite" src="${url}" alt="" loading="lazy">` : '';
};

const pct = (m: number) => `${Math.round(m * 100)}%`;

/** "Strong vs heavy, buildings · weak vs light · can't hit air", from the damage table. */
export function matchupText(t: AttackType): string {
  const row = DAMAGE_TABLE[t];
  const armors = Object.keys(row) as ArmorType[];
  const strong = armors.filter((a) => row[a] > 1).map((a) => `${ARMOR_TEXT[a]} ${pct(row[a])}`);
  const weak = armors.filter((a) => row[a] > 0 && row[a] < 1).map((a) => `${ARMOR_TEXT[a]} ${pct(row[a])}`);
  const none = armors.filter((a) => row[a] === 0).map((a) => ARMOR_TEXT[a]);
  return [
    strong.length ? `strong vs ${strong.join(', ')}` : '',
    weak.length ? `weak vs ${weak.join(', ')}` : '',
    none.length ? `can't hit ${none.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Which attack types hurt this armor most, and which can't touch it. */
function defenseText(a: ArmorType): string {
  const types = Object.keys(DAMAGE_TABLE) as AttackType[];
  const hurts = types.filter((t) => DAMAGE_TABLE[t][a] > 1).map((t) => ATTACK_TEXT[t]);
  const immune = types.filter((t) => DAMAGE_TABLE[t][a] === 0).map((t) => ATTACK_TEXT[t]);
  return [
    hurts.length ? `takes extra from ${hurts.join(', ')}` : '',
    immune.length ? `untouchable by ${immune.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

const roleOf = (d: UnitDef) =>
  d.sovereign ? 'Sovereign' : d.builder ? 'Builder' : (d.trains ?? []).length ? 'Trainer' : null;

const domainText = (d: UnitDef) =>
  d.air ? 'flies' : d.domain === 'naval' ? 'water only' : d.domain === 'amphibious' ? 'land and water' : null;

/** Where a unit comes from: the buildings (or Elders) that train it. */
function sources(f: FactionDef, id: string): string {
  const from = [
    ...Object.values(f.buildings)
      .filter((b) => b.trains.includes(id))
      .map((b) => b.name),
    ...Object.values(f.units)
      .filter((u) => (u.trains ?? []).includes(id))
      .map((u) => `${u.name} (called up)`),
  ];
  return from.join(', ');
}

/** A compact stat block for one unit def, used in the codex and the in-game details card. */
export function unitStats(d: UnitDef): string {
  const tags = [roleOf(d), domainText(d)].filter(Boolean).join(' · ');
  return `<dl class="stat-grid">
    <dt>HP</dt><dd>${d.hp}</dd>
    <dt>Attack</dt><dd>${d.attack} ${ATTACK_TEXT[d.attackType]}</dd>
    <dt>Range</dt><dd>${d.range}</dd>
    <dt>Move</dt><dd>${d.move}</dd>
    <dt>Armor</dt><dd>${ARMOR_TEXT[d.armor]}</dd>
    <dt>Cost</dt><dd>${d.cost ? `<span class="gold">${d.cost}</span> mana` : '—'}</dd>
  </dl>${tags ? `<p class="tags">${esc(tags)}</p>` : ''}`;
}

/** Terrain rules for a unit, in the same "Name: rule" form as keywords. */
export function terrainTraits(d: UnitDef): string[] {
  const siege = d.vsBuildings ?? 1;
  const out: string[] = siege !== 1 ? [`Siege: ×${siege} damage to buildings and bridges`] : [];
  if (d.vsAir !== undefined)
    out.push(
      d.air
        ? `Air superiority: ×${d.vsAir} damage against fliers`
        : `Flak: can hit fliers (×${d.vsAir} damage)`,
    );
  if (d.vsNaval !== undefined && d.vsNaval !== 1)
    out.push(
      `Ship-breaker: ×${d.vsNaval} damage to anything on the water (ships, sea beasts, embarked units)`,
    );
  if (d.crust)
    out.push(
      `Lava crust: water it crosses hardens into a deck anyone can walk, for ${d.crust} turns or until broken`,
    );
  if (d.air) return out;
  if (d.domain === 'naval')
    return d.stride?.includes('water') ? [...out, 'Swift swimmer: double speed in water'] : out;
  if (d.bulky) out.push('Bulky: too big to enter forests');
  if (d.stride?.includes('forest')) out.push('Woodland stride: full speed in forests (others pay double)');
  if (d.stride?.includes('beach')) out.push('Shore stride: full speed on beaches (others pay half again)');
  if (d.stride?.includes('water') && d.domain !== 'ground') out.push('Swift swimmer: double speed in water');
  if (d.landSpeed !== undefined && d.landSpeed < 1)
    out.push(`Sea beast: crawls at ×${+d.landSpeed.toFixed(2)} speed out of the water`);
  return out;
}

export function keywordList(d: UnitDef): string {
  const lines = [...d.keywords.map((k) => KEYWORD_TEXT[k] ?? k), ...terrainTraits(d)];
  if (lines.length === 0) return '';
  return `<ul class="keywords">${lines
    .map((line) => {
      const [name, rest] = line.split(/:\s*/, 2);
      return `<li><b>${esc(name ?? line)}</b>${rest ? `: ${esc(rest)}` : ''}</li>`;
    })
    .join('')}</ul>`;
}

/** The in-game details card for a unit (yours or an enemy's). */
export function unitCard(
  d: UnitDef,
  live?: { hp: number; movesLeft?: number; owner?: string; ownerName?: string },
  link = true,
): string {
  const owner = live?.ownerName
    ? ` <span class="player-name" data-player="${esc(live.owner ?? '')}">${esc(live.ownerName)}</span>`
    : '';
  const faction = FACTIONS[d.faction]?.name;
  return `<div class="unit-card">
    ${sprite(d.id)}<h3>${esc(d.name)}${owner}${faction ? ` <span class="muted">· ${esc(faction)}</span>` : ''}</h3>
    ${live ? `<p class="hp-row">HP <b>${live.hp}</b>/${d.hp}${live.movesLeft !== undefined ? ` · move ${Math.round(live.movesLeft)}/${d.move}` : ''}</p>` : ''}
    ${unitStats(d)}
    <p class="matchup">${esc(matchupText(d.attackType))}</p>
    <p class="matchup">${esc(defenseText(d.armor))}</p>
    <p class="blurb">${esc(d.blurb)}</p>
    ${keywordList(d)}
    ${link ? `<a class="small-link" href="${import.meta.env.BASE_URL}?mode=codex#${d.id}" target="_blank" rel="noopener">Encyclopedia</a>` : ''}
  </div>`;
}

/** The in-game details card for a building. */
export function buildingCard(
  b: BuildingDef,
  live: { hp: number; remaining: number; owner: string; ownerName: string },
): string {
  const f = FACTIONS[b.faction];
  return `<div class="unit-card">
    <h3>${esc(b.name)} <span class="player-name" data-player="${esc(live.owner)}">${esc(live.ownerName)}</span>${f ? ` <span class="muted">· ${esc(f.name)}</span>` : ''}</h3>
    <p class="hp-row">HP <b>${live.hp}</b>/${b.hp}${live.remaining > 0 ? ` · <span class="gold">finished in ${live.remaining}</span>` : ''} · armor: buildings</p>
    <p class="blurb">${esc(b.blurb)}</p>
    ${f ? `<p class="matchup">${esc(buildingFacts(b, f))}</p>` : ''}
    <p class="matchup">${esc(defenseText('structure'))}</p>
  </div>`;
}

function buildingFacts(b: BuildingDef, f: FactionDef): string {
  const facts: string[] = [];
  if (b.buildTurns > 0) facts.push(`${b.buildTurns} turn${b.buildTurns === 1 ? '' : 's'} to build`);
  else if (b.role === 'hall') facts.push('you start with it');
  if (b.trains.length) facts.push(`trains ${b.trains.map((id) => f.units[id]?.name ?? id).join(', ')}`);
  if (b.foodBonus) facts.push(`+${b.foodBonus} Hell Food a turn`);
  if (b.foodCap) facts.push(`+${b.foodCap} Hell Food cap`);
  if (b.onRift) facts.push('on a rift site');
  if (b.upgradeOf) facts.push(`upgrades a ${f.buildings[b.upgradeOf]?.name ?? b.upgradeOf}`);
  if (b.anchor) facts.push('opens a second Hellgate');
  if (b.onWater) facts.push('built on open water');
  else if (b.coastal) facts.push('built on the shore');
  if (b.bridge) facts.push('spans a river; fragile');
  return facts.join(' · ');
}

function hellTraits(f: FactionDef): string[] {
  const t = f.hell;
  const out: string[] = [];
  if (t.delverMove) out.push(`<b>Light-footed:</b> Delvers move ${t.delverMove} hexes.`);
  if (t.hellsworn)
    out.push(
      '<b>Hellsworn:</b> unhurt units draw demons half as hard; Bloodied ones twice as hard as anyone else.',
    );
  if (t.offering)
    out.push(
      `<b>Offering:</b> a Warden can burn itself to put ${DEFAULT_HELL_TUNING.offering.heat} Heat on a hex within ${DEFAULT_HELL_TUNING.offering.range}, luring demons away.`,
    );
  if (t.cleansing)
    out.push(
      '<b>Cleansing:</b> Wardens can clear Husks; Delvers wash away Heat and make no Sin (no Larvae).',
    );
  if (t.wanderingGate)
    out.push('<b>Wandering gate:</b> its Hellgate is a Gate-Shade that moves 1 hex a turn.');
  return out;
}

const HELL_UNITS = DEFAULT_HELL_TUNING.units;

/** The whole encyclopedia page. */
export function renderCodex(root: HTMLElement) {
  const factions = PLAYABLE_FACTIONS.map((id) => FACTIONS[id]!).filter(Boolean);
  const toc = factions
    .map(
      (f) =>
        `<li><a href="#faction-${f.id}">${esc(f.name)}</a><ul>${Object.values(f.units)
          .map((u) => `<li><a href="#${u.id}">${esc(u.name)}</a></li>`)
          .join('')}</ul></li>`,
    )
    .join('');
  const attackTypes = Object.keys(DAMAGE_TABLE) as AttackType[];
  const armors = Object.keys(DAMAGE_TABLE.melee) as ArmorType[];
  const table = `<table class="damage-table">
    <thead><tr><th>Attack \\ Armor</th>${armors.map((a) => `<th>${ARMOR_TEXT[a]}</th>`).join('')}</tr></thead>
    <tbody>${attackTypes
      .map(
        (t) =>
          `<tr><th>${ATTACK_TEXT[t]}</th>${armors
            .map((a) => {
              const m = DAMAGE_TABLE[t][a];
              return `<td class="${m === 0 ? 'none' : m > 1 ? 'strong' : m < 1 ? 'weak' : ''}">${m === 0 ? '—' : pct(m)}</td>`;
            })
            .join('')}</tr>`,
      )
      .join('')}</tbody></table>`;
  const sections = factions
    .map((f) => {
      const units = Object.values(f.units)
        .map(
          (u) => `<article class="codex-entry" id="${u.id}">
            ${sprite(u.id)}<h3>${esc(u.name)}</h3>
            <p class="blurb">${esc(u.blurb)}</p>
            ${unitStats(u)}
            <p class="matchup">${esc(matchupText(u.attackType))}</p>
            <p class="matchup">${esc(defenseText(u.armor))}</p>
            ${keywordList(u)}
            ${(u.trains ?? []).length ? `<p class="muted">Calls up: ${u.trains!.map((id) => esc(f.units[id]?.name ?? id)).join(', ')}</p>` : ''}
            ${sources(f, u.id) ? `<p class="muted">Trained at: ${esc(sources(f, u.id))}</p>` : ''}
          </article>`,
        )
        .join('');
      const buildings = Object.values(f.buildings)
        .map(
          (b) => `<article class="codex-entry building" id="${b.id}">
            ${sprite(b.id)}<h3>${esc(b.name)}</h3>
            <p class="blurb">${esc(b.blurb)}</p>
            <dl class="stat-grid"><dt>HP</dt><dd>${b.hp}</dd><dt>Cost</dt><dd>${b.cost ? `<span class="gold">${b.cost}</span> mana` : '—'}</dd></dl>
            <p class="muted">${esc(buildingFacts(b, f))}</p>
          </article>`,
        )
        .join('');
      const traits = hellTraits(f);
      return `<section class="codex-faction" id="faction-${f.id}" data-faction="${f.id}">
        <h2>${esc(f.name)}</h2>
        <p class="faction-blurb">${esc(f.blurb)}</p>
        ${f.claimsRifts ? '<p class="muted">Claims rift sites by standing on them; it has no Rift Stones.</p>' : ''}
        <h4>Units</h4><div class="codex-grid">${units}</div>
        ${buildings ? `<h4>Buildings</h4><div class="codex-grid">${buildings}</div>` : ''}
        ${traits.length ? `<h4>In Hell</h4><ul class="traits">${traits.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}
      </section>`;
    })
    .join('');
  root.innerHTML = `<div class="codex-page">
    <header class="codex-head">
      <a href="${import.meta.env.BASE_URL}" class="small-link">← Menu</a>
      <h1>Encyclopedia</h1>
      <p class="muted">Every unit and building, from the game's own data.</p>
    </header>
    <nav class="codex-toc"><ul>${toc}<li><a href="#combat">Combat</a></li><li><a href="#hell">Hell</a></li></ul></nav>
    <main>
      ${sections}
      <section class="codex-faction" id="combat">
        <h2>Combat</h2>
        <p>Damage is attack × the multiplier for the target's armor. If the target survives and you're in its range, it strikes back at ${pct(RETALIATION_FACTOR)} (unless you have Ambush, or it's Stiff). Units that held still last turn with Fortify take less.</p>
        ${table}
      </section>
      <section class="codex-faction" id="hell">
        <h2>Hell</h2>
        <div class="codex-grid">
          <article class="codex-entry" id="hell-delver"><h3>Delver</h3><p class="blurb">Harvests mana from wells. Unarmed; caught on a well it becomes a Husk.</p>
            <dl class="stat-grid"><dt>Food</dt><dd>${HELL_UNITS.delver.food}</dd><dt>HP</dt><dd>${HELL_UNITS.delver.hp}</dd><dt>Move</dt><dd>${HELL_UNITS.delver.move}</dd></dl></article>
          <article class="codex-entry" id="hell-warden"><h3>Warden</h3><p class="blurb">Fights Larvae and Husks. Fighting leaves Heat, which draws demons.</p>
            <dl class="stat-grid"><dt>Food</dt><dd>${HELL_UNITS.warden.food}</dd><dt>HP</dt><dd>${HELL_UNITS.warden.hp}</dd><dt>Move</dt><dd>${HELL_UNITS.warden.move}</dd><dt>Attack</dt><dd>${HELL_UNITS.warden.attack}</dd></dl></article>
          <article class="codex-entry" id="hell-demon"><h3>Demon</h3><p class="blurb">Can't be fought. Hunts the most attractive hex within ${DEFAULT_HELL_TUNING.demon.sense}: moving or harvesting units, Bloodied units, Heat, and a little for Sin and Larvae. Units standing still go unnoticed. Each phase it moves or strikes, never both, so you get a turn to slip away. Residents start somewhere and roam; wanderers come through cracks.</p></article>
          <article class="codex-entry" id="hell-larva"><h3>Larva</h3><p class="blurb">Hatches when your Sin ring fills. Hunts your units; Wardens can kill it.</p>
            <dl class="stat-grid"><dt>HP</dt><dd>${DEFAULT_HELL_TUNING.larva.hp}</dd><dt>Move</dt><dd>${DEFAULT_HELL_TUNING.larva.move}</dd><dt>Attack</dt><dd>${DEFAULT_HELL_TUNING.larva.attack}</dd></dl></article>
          <article class="codex-entry" id="hell-husk"><h3>Husk</h3><p class="blurb">What's left of a Delver caught on a well. It blocks the well and gives off Heat until a Warden clears it.</p>
            <dl class="stat-grid"><dt>HP</dt><dd>${DEFAULT_HELL_TUNING.husk.hp}</dd></dl></article>
        </div>
      </section>
    </main>
  </div>`;
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
