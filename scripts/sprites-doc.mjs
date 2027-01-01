// Generates docs/sprites.md: style guide + every sprite the game needs, from the faction data.
import { FACTIONS, PLAYABLE_FACTIONS } from '../packages/engine/src/index.ts';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

const LOOK = {
  // Concord
  'sky-sovereign':
    'Tall knight in a winged great-helm with a gold circlet, white-and-blue tabard, long blue cape, greatsword planted point-down. Regal, still.',
  'sky-builder':
    'Stocky mason in a blue cap and leather apron, hammer over one shoulder, a dressed stone block at his feet.',
  'sky-spearman': 'Helmeted footman behind a blue kite shield with a gold cross, long spear upright.',
  'sky-longbow': 'Hooded archer in green, a bow taller than they are, quiver at the hip.',
  'sky-windcaller':
    'Robed mage in white and sky blue, staff topped with a blue orb, wind swirling around the hem.',
  'sky-gryphon':
    'Rider on a white-feathered gryphon with tawny lion hindquarters, wings half-spread, lance couched. Flier: no ground contact.',
  // Cinder
  'cin-sovereign':
    'Huge figure in black plate with curling bone horns and a crown of embers, eyes glowing orange, red cape, greataxe.',
  'cin-builder': 'Hunched smith in a soot-black hood and leather apron, glowing tongs holding a hot ingot.',
  'cin-thrall':
    'Ash-grey humanoid with glowing orange cracks in its skin, crude iron cleaver, hollow ember eyes.',
  'cin-pyromancer':
    'Deep-red hooded robe, face in shadow but for a glowing mouth, a fireball cupped in one hand.',
  'cin-imp': 'Small red winged devil with bone horns, barbed tail and a wicked grin. Flier: hovering.',
  'cin-brute':
    'Hulking body of black rock with lava seams, enormous stone fists, tiny glowing eyes. Wider than tall.',
  'cin-salamander':
    'Long, low fire-lizard of dark red scales with glowing orange seams and spots, yellow eyes, wisps of steam rising off its back. Wider than tall.',
  // Tidecourt
  'tide-sovereign':
    'Queen in teal and pearl with flowing sea-green hair, a pearl crown and a golden trident. Calm, glowing faintly.',
  'tide-builder': 'Slender figure in teal wraps coaxing a branch of pink coral to grow from their palm.',
  'tide-reefguard':
    'Warrior in teal scale armour with a fin-crested helm behind a big pearl scallop-shell shield, short spear.',
  'tide-harpooner': 'Lean hunter in a sea-blue coat, barbed harpoon on a coiled rope line.',
  'tide-priest':
    'Robed priest in pearl and teal, staff topped with a fan shell, healing droplets drifting around them.',
  'tide-siren':
    'Merfolk singer: coral-red hair, teal fish tail, mouth open in song, faint music motes. Amphibious, so it sits on wet ground.',
  'tide-leviathan':
    'Sea serpent breaching: deep-blue coils, pale fin ridge, glowing gold eye. Only the upper body above the waterline. Water only.',
  // Thornwild
  'thorn-sovereign':
    'Ancient matriarch with bone antlers threaded with red berries, moss-green leaf hair, a gown of hanging moss, gnarled staff.',
  'thorn-elder':
    'Bearded old druid in a moss-green hood and bark-brown robes, leaning on a twisted staff with a sprout at its tip.',
  'thorn-wolfkin':
    'Wolf-headed beastman in hide straps and a ragged leather kilt, bone club, snarling, crouched to run. See the reference images.',
  'thorn-spitter':
    'Bulbous carnivorous pod-plant on root legs, a thorn-lined mouth, barbed thorns bristling.',
  'thorn-treewalker':
    'Walking tree: bark body with a face in the trunk, leafy crown, root feet, branch arms. Heavy and slow.',
  'thorn-stormcrow': 'Huge storm-dark crow with crackling blue lightning along its wing edges. Flier.',
};

const BUILD_LOOK = {
  hall: 'the faction seat: largest building, a keep or palace',
  barracks: 'where infantry trains',
  aerie: 'where fliers roost and train',
  harbor: 'a quay with a ship slip, built on the water',
  granary: 'food store (more Food in Hell)',
  riftStone: 'a standing stone raised on a purple rift site, faint glow',
  riftAnchor:
    'an upgraded rift stone that opens a second Hellgate: bigger, with a swirling purple portal eye',
  bridge: 'a fragile span over water',
  crust: "a Salamander's wake: lava crust over water that lasts 3 turns",
};
const FACTION_STYLE = {
  concord: 'white stone, sky-blue roofs and cloth, polished steel, gold trim. Noble, clean, airy.',
  cinder: 'black basalt and iron, ember orange and magma glow, blood-red banners, bone horns. Menacing.',
  tidecourt: 'teal and sea-blue, coral pink, pearl white, gold accents, everything a little wet. Graceful.',
  thornwild: 'bark brown, moss green, bone white, berry red, storm grey. Wild, overgrown, no metal.',
};

const anims = (u) => {
  const a = ['idle (4, loop)', 'move (6, loop)'];
  a.push(u.attackType === 'melee' ? 'attack (5, hit on 3)' : 'attack (5, release on 3)');
  a.push('hit (2)', 'death (5)');
  const extra = {
    heal: 'heal (4)',
    convert: 'convert/sing (4)',
    forage: 'forage (4)',
    rite: 'rite (6)',
    burn: '',
  };
  for (const k of u.keywords) if (extra[k]) a.push(extra[k]);
  if ((u.trains ?? []).length) a.push('call up (4)');
  if (u.builder) a.push('build (4, loop)');
  return a.join(' · ');
};
const size = (r) => (r >= 18 ? 'large' : r >= 14 ? 'medium-large' : r >= 12 ? 'medium' : 'small');
const factionOf = (id) => PLAYABLE_FACTIONS.find((f) => FACTIONS[f].units[id] || FACTIONS[f].buildings[id]);
const status = (id) => {
  const dir = `${ROOT}/packages/engine/src/factions/${factionOf(id)}/art`;
  if (existsSync(`${dir}/${id}.png`)) return '**painted**';
  return existsSync(`${dir}/${id}.svg`) ? 'SVG placeholder' : '—';
};

let units = '';
let buildings = '';
let nUnits = 0;
let nBuild = 0;
for (const fid of PLAYABLE_FACTIONS) {
  const f = FACTIONS[fid];
  units += `\n### ${f.name}\n\nPalette: ${FACTION_STYLE[fid]}\n\n| id | Name | Size | Attack | Look | Animations (frames) | Now |\n| --- | --- | --- | --- | --- | --- | --- |\n`;
  for (const u of Object.values(f.units)) {
    nUnits++;
    const tags = [
      u.air ? 'flier' : u.domain === 'naval' ? 'naval' : u.domain === 'amphibious' ? 'amphibious' : '',
      u.sovereign ? 'sovereign' : '',
    ]
      .filter(Boolean)
      .join(', ');
    units += `| \`${u.id}\` | ${u.name}${tags ? ` (${tags})` : ''} | ${size(u.radius)} | ${u.attackType}${u.range > 30 ? `, range ${u.range}` : ''} | ${LOOK[u.id] ?? u.blurb} | ${anims(u)} | ${status(u.id)}${u.id === 'thorn-wolfkin' ? ' (painted reference in docs)' : ''} |\n`;
  }
  const bs = Object.values(f.buildings);
  if (bs.length) {
    buildings += `\n### ${f.name}\n\n| id | Name | Role | Notes | Now |\n| --- | --- | --- | --- | --- |\n`;
    for (const b of bs) {
      nBuild++;
      const notes = [
        BUILD_LOOK[b.role] ?? '',
        b.onWater ? 'stands on open water' : b.coastal ? 'on the shore' : '',
        b.role === 'bridge'
          ? 'drawn as a plank deck between banks; needs a tileable deck texture and rails, not a sprite'
          : b.role === 'crust'
            ? 'drawn as a round-ended strip over water; needs a tileable crust texture in three cooling stages, not a sprite (see [the Salamander spec](art/salamander.md))'
            : '',
      ]
        .filter(Boolean)
        .join('; ');
      buildings += `| \`${b.id}\` | ${b.name} | ${b.role} | ${notes} | ${b.role === 'bridge' || b.role === 'crust' ? '—' : status(b.id)} |\n`;
    }
  }
}

const md = `# Sprites

What art the game needs, and how to make it. The tables below are generated from the faction data (\`packages/engine/src/factions/*/faction.json\`) by \`npm run sprites-doc\`, so ids and stats are exact. Edit descriptions in \`scripts/sprites-doc.mjs\`, not here.

**Status:**
- **Now:** every faction unit and building has a simple SVG placeholder in \`factions/<faction>/art/<id>.svg\`. A painted PNG in the same folder (\`<id>.png\`) replaces it, and the game draws it standing on an oval base like a miniature. All of them are animated in code (walk, lunge, projectiles, hit flash, death fade, idle bob; see \`apps/client/src/overworld/anim.ts\`).
- **Goal:** painted sprites with frame animations, at the polish of classic 2D fantasy strategy games. It must be our own original art: don't copy or imitate any existing game's characters or sprites.

Counts: ${nUnits} units, ${nBuild} buildings (incl. bridges), plus Hell pieces, terrain and effects below.

## Style guide

- **Look:** hand-painted, detailed but readable at small size. Strong silhouette, clear value contrast, slightly exaggerated proportions (big weapons, big heads on small units). Lit from the top left. Each faction has a palette, listed with its units.
- **View:** three-quarter view, full body, facing right. The game mirrors sprites to face left.
- **Ownership:** don't paint team colours. The game puts every unit on a token ringed in the owner's colour. A later option is a team-colour mask, a separate greyscale layer marking cloth or plume areas to tint.
- **Background:** for generation, a flat \`#FF00FF\` magenta background with no shadows, scenery or text. The keying script turns it into transparency, so keep magenta out of the subject; Cinder reds and Tidecourt corals are fine.
- **Ground shadow:** none. The game draws the token and shadow.

### Reference

These set the bar for quality and consistency. The Wolfkin is a base pose and an attack pose of the same character, made by editing from the reference. The Spearman is in the game now.

| Wolfkin base | Wolfkin attack | Spearman (in game) |
| --- | --- | --- |
| ![Wolfkin base](sprites/wolfkin-reference.png) | ![Wolfkin attack](sprites/wolfkin-attack-reference.png) | ![Spearman](sprites/spearman-reference.png) |

## Technical spec

| | |
| --- | --- |
| Generate at | 1024 × 1024 (square), subject centred, flat \`#FF00FF\` background |
| Final frame | 256 × 256 PNG with alpha. Shown at about 40–250 px depending on zoom. |
| Baseline | Feet on y = 224 of 256 (the 7/8 line) for every frame of a unit, so frames don't jitter and every unit stands on its base. Fliers are centred. Naval units have the waterline at y = 192. |
| Scale by size | small ≈ 70% of frame height, medium ≈ 80%, medium-large ≈ 88%, large fills the frame |
| Frame timing | idle 200 ms, move 100 ms, attack 90 ms, hit 80 ms, death 120 ms (adjustable per unit) |
| Packing | one sheet per unit: \`factions/<faction>/art/<id>.png\` + \`<id>.json\` (Pixi spritesheet: \`frames\` and \`animations\` named \`idle\`, \`move\`, \`attack\`, \`hit\`, \`death\`, plus extras such as \`heal\`) |
| Buildings | 192 × 192 frame; base on y = 176; optional 4-frame ambient loop (forge fire, rift glow, waves) and an under-construction frame |

Until a unit has a sheet, the game uses its SVG and code animation. Partial sheets are fine: any missing animation falls back to code.

### Animations per unit

- **idle:** a breathing loop, with a small weapon or cloth motion. It must loop seamlessly.
- **move:** a walk or run cycle. Fliers flap, the naval unit undulates.
- **attack:** windup, strike or release, recover. Mark the contact or release frame (usually 3) so damage numbers and projectiles sync.
- **hit:** a flinch. **death:** a collapse, ending on an empty or faded last frame.
- **Extras**, for units with abilities: heal, convert (sing), forage, rite, call up (Elders), build (builders).

## Pipeline (with an image model)

1. **Base:** generate the unit from the template prompt below plus its *Look*. Pick the best of a few.
2. **Frames:** for each animation frame, edit the base image as a reference, asking for the same character, design, colours, scale and framing in the new pose. Generating from the reference, not from scratch, is what keeps the character consistent; see the Wolfkin pair.
3. **Key and align:** \`python3 scripts/key-sprite.py IN.png packages/engine/src/factions/<faction>/art/<id>.png --size <size> [--flier]\`. It keys out the magenta with a soft, despilled edge, trims, scales to the size class and puts the feet on the baseline. A unit's PNG shows up in game, the details card and the encyclopedia on the next build.
4. **Pack** the frames into the sheet and JSON, and review them in the encyclopedia and in game.

Cost: about 20 frames × ${nUnits} units ≈ ${nUnits * 20} images for full animation, or ${nUnits * 2} for the minimum (base and attack per unit, the rest animated in code). Free account quotas are far too small for this (Antigravity CLI allowed about 4 images a week). Use a Gemini API key or another paid image API.

**Template prompt:**

> Hand-painted 2D fantasy strategy game unit sprite, detailed, readable at small size, strong silhouette, lit from the top left. Full body, three-quarter view facing right, centred, feet near the bottom. Flat solid #FF00FF magenta background, no shadow, no scenery, no text. Subject: {Look}. Palette: {faction palette}.

**Frame edit prompt:**

> Using the reference image, draw the SAME character: identical design, colours, clothing, equipment, art style, scale and framing, feet at the same height, same flat #FF00FF background. New pose: {pose}, frame {n} of {count}.

## Units
${units}
## Buildings
${buildings}
## Hell pieces

Hex-board pieces, shown in a hex about 90 px across. Same style; a top-down three-quarter view works best on hexes.

| id | Piece | Notes | Animations |
| --- | --- | --- | --- |
| \`hell-delver\` | Delver | hooded harvester with a mana lantern; one per faction would be a nice later touch | idle, move, harvest loop, caught (becomes a Husk) |
| \`hell-warden\` | Warden | armoured guard with a glowing blade | idle, move, attack, death; Cinder's Offering (self-immolation) |
| \`hell-demon-resident\` | Resident demon | big, territorial, can't be fought; reads as a threat at a glance | idle, move, catch |
| \`hell-demon-wanderer\` | Wanderer | gaunt and fast-looking, comes through cracks | idle, move, catch, fade out |
| \`hell-larva\` | Larva | grub-like, hatches from Sin | hatch, idle, move, attack, death |
| \`hell-husk\` | Husk | the desiccated, rooted remains of a caught Delver, blocking a well | idle (faint pulse), destroyed |
| \`hell-gate\` | Hellgate | your entry point; its seal can be battered | idle, battered, overrun, closed |
| \`hell-gate-shade\` | Gate-Shade | Thornwild's moving gate: a drifting shadowy portal | idle, move |
| \`hell-well-{shallow,middling,deep}\` | Mana wells | three sizes of glowing pool | ambient loop; husked state |
| — | Heat and Sin | tile overlays: heat shimmer (4 levels) and a purple Sin ring | loops |

## Terrain (Overworld)

These are tileable textures that fill polygons, not sprites, all 256 × 256 and seamless:
- **Grass:** two or three variants.
- **Forest:** a canopy texture plus scattered tree tufts along the edges.
- **Water:** with animated ripples (4 frames) and a shoreline edge strip.
- **Rock and cliff:** impassable.
- **Rift site:** purple swirl decal with a glow loop.
- **Burning ground:** a 4-frame fire loop.
- **Bridge:** plank deck and rails.
- **Lava crust:** cooled black rock with glowing cracks, in three cooling stages (see [the Salamander spec](art/salamander.md)).

## Effects and projectiles

64 × 64, 4–6 frames unless noted:
- **Projectiles:** arrow, harpoon, thorn, fireball (with trail), wind gust, magic bolt, siege shot.
- **Impacts:** hit spark (melee), splash ring, burn flare.
- **Abilities:** heal sparkle, siren-song notes (convert), forage leaves, rite circle (8 frames), call-up burst (a unit spawning from leaves).
- **Buildings:** collapse dust and rubble.

## UI

- Faction crests: 4 at 256 × 256.
- Optional portraits for the encyclopedia: 256 × 256 busts of each unit.
`;
writeFileSync(`${ROOT}/docs/sprites.md`, md);
console.log(`docs/sprites.md: ${nUnits} units, ${nBuild} buildings`);
