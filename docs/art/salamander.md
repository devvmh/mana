# Art spec: Salamander and Lava Crust (Cinder Throne)

What to generate for the Salamander (`cin-salamander`) and the lava crust it leaves on water (`cin-crust`), and how to get it into the game. It follows the general pipeline, style guide and technical spec in [sprites.md](../sprites.md). Where this page is silent, that page applies.

All art must be original. Don't reference or imitate any existing game's creatures, sprites or textures.

## In the game

- **Salamander:** Cinder's amphibious melee unit (15 HP, attack 6, heavy, move 170). It walks and swims at the same speed. Its bite does ×1.5 to anything on the water.
- **Lava crust:** open water the Salamander crosses hardens behind it into a crust that anyone can walk on and ships can't pass. It sinks after 3 of its owner's turns, or once broken (3 HP).
- **How it reads at play size:** the Salamander is shown at about 40–120 px. Players must see at a glance that it's a low, long beast, not a soldier, and that it belongs to Cinder. The crust must read as walkable ground, not as fire: dark rock first, glow second.

## 1. Salamander sprite

|            |                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Id / file  | `cin-salamander` → `packages/engine/src/factions/cinder/art/cin-salamander.png` (idle 1, the still) + `art/sheets/cin-salamander.png` and `.json` (the sheet)                                                     |
| Size class | medium. It's wider than tall, so the width sets the scale: about 85% of the frame width, about 45% of its height.                                                                                                 |
| Frame      | 256 × 256 PNG with alpha. Feet on the baseline, y = 224.                                                                                                                                                          |
| Facing     | three-quarter view, facing right (the game mirrors it to face left)                                                                                                                                               |
| Palette    | Cinder: black basalt, ember orange and magma glow, blood red. Body dark red to oxblood, belly and seams glowing orange, eyes yellow. Keep magenta out of it.                                                      |
| Silhouette | long and low: blunt wedge head, thick neck, four splayed short legs, a long tapering tail held off the ground. A crest of hot spines along the back. 2–4 thin wisps of steam rising off the back, always present. |
| Don't      | no rider, armour, weapons or wings; no flames covering the body (it's hot, not burning); no ground, water or shadow in the frame.                                                                                 |

### Base prompt

Use this for the idle frame 1, the reference for everything else. Generate at 1024 × 1024 and pick the best of 3–4.

> Hand-painted 2D fantasy strategy game unit sprite, detailed, readable at small size, strong silhouette, lit from the top left. Full body, three-quarter view facing right, centred, feet near the bottom. Flat solid #FF00FF magenta background, no shadow, no scenery, no text. Subject: a long, low fire-lizard (a salamander beast) with dark red to oxblood scales, glowing ember-orange seams between the scales and orange spots along its flanks, a blunt wedge-shaped head with small yellow eyes, thick neck, four short splayed clawed legs, a long tapering tail held just off the ground, a ridge of hot spines along its back, thin wisps of white steam rising from its back. Menacing but animal, no armour, no rider. Wider than tall. Palette: black basalt, ember orange and magma glow, blood red.

### Animations

Make each frame from the base with the frame edit prompt in [sprites.md](../sprites.md#pipeline-with-an-image-model), filling in `{pose}`, `{n}` and `{count}` from the table. Keep the head height and baseline fixed across a loop.

| Animation         | Frames | Timing | Poses                                                                                                                                                                                                                                                                                                       |
| ----------------- | ------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| idle (loop)       | 4      | 200 ms | 1 base · 2 flanks swell (breath in), seams brighten · 3 tongue flick, tail tip curls up · 4 flanks settle (breath out), steam puffs a little higher. Loops 4 → 1.                                                                                                                                           |
| move (loop)       | 6      | 100 ms | A lizard walk, diagonal legs together, body swinging side to side: 1 front-right and back-left forward · 2 passing · 3 body bends left · 4 front-left and back-right forward · 5 passing · 6 body bends right. The tail swings opposite the body.                                                           |
| swim (loop)       | 6      | 110 ms | **Optional, for later:** the game doesn't switch to a swim state yet. Body half under, waterline at y = 192 (don't paint water; cut the body off flat at the waterline). Legs tucked, the tail sculls in an S-curve, more steam boiling up where the body meets the surface. Frames go through the S-curve. |
| attack (hit on 3) | 5      | 90 ms  | 1 head draws back, jaws closed, shoulders low · 2 lunge begins, jaws open wide showing an orange-glowing throat · 3 **contact:** fully lunged, jaws snapping shut, a burst of steam from the mouth · 4 recoil · 5 back to the base pose.                                                                    |
| hit               | 2      | 80 ms  | 1 flinch: head pulled back and twisted away, seams flare bright · 2 halfway back to base.                                                                                                                                                                                                                   |
| death             | 5      | 120 ms | 1 rears up · 2 rolls onto its side · 3 seams go dull red · 4 seams black, a last gout of steam · 5 faded to empty (about 20% opacity, or blank).                                                                                                                                                            |

**Minimum set** (the rest falls back to code animation): the base (idle 1) and attack frame 3.

### Key, align, pack

1. Key each frame: `python3 scripts/key-sprite.py IN.png packages/engine/src/factions/cinder/art/cin-salamander-<anim>-<n>.png --size medium`. Check that the steam wisps survive keying; if the despill eats them, key with a larger edge softness and lift them back in by hand.
2. Save idle 1 as `cin-salamander.png` (the still the game draws today), and pack every frame into `sheets/cin-salamander.png` + `sheets/cin-salamander.json` (a Pixi spritesheet with `frames`, and `animations` named `idle`, `move`, `attack`, `hit`, `death`, plus `swim` once it's used).
3. Review it in the encyclopedia and in game, on land and in the river. The placeholder `cin-salamander.svg` stays as the fallback.

## 2. Lava crust texture

The crust isn't a sprite. The game draws each piece as a strip with round ends, 40 wide, laid over water along the Salamander's path, and fills it with a texture. The texture's width runs across the strip and its height runs along it, tiled. So:

|            |                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Id / files | `cin-crust-1.webp` (fresh), `cin-crust-2.webp` (cooling), `cin-crust-3.webp` (about to sink), in `packages/engine/src/factions/cinder/art/`                               |
| Size       | 512 × 512, square. RGBA.                                                                                                                                                  |
| View       | straight down (top-down, not three-quarter), lit from the top left                                                                                                        |
| Tiling     | **seamless top to bottom** (it repeats along the strip). It doesn't need to tile left to right.                                                                           |
| Edges      | the left and right 10% are ragged and translucent: rock breaking up into the water, so the strip doesn't end in a hard line. Keep it opaque in the middle 80%.            |
| Stages     | the game shows stage 1 on the turn it's laid, 2 on the next, 3 on the last                                                                                                |
| Don't      | no open flames, no smoke columns, nothing with height. It must look safe to walk on. No water painted in the middle (the game's water shows under the translucent edges). |

### Texture prompts

For stage 1 (then edit it for stages 2 and 3, so the rock pattern stays the same):

> Seamless tileable top-down game texture, hand-painted, lit from the top left. A crust of freshly cooled lava floating on water: plates of black basalt rock with a rough, ropey surface, separated by a network of thin bright ember-orange and yellow cracks that glow, with a few small steaming vents. The rock plates break up into small floating chunks toward the left and right edges. Dark, readable as solid ground. Flat top-down view, no perspective, no shadows cast off the frame, no text.

> Stage 2 (edit from stage 1): the SAME rock plates and crack pattern, cooler. The cracks are dull red with only a few orange points, the rock a little greyer, no steam.

> Stage 3 (edit from stage 1): the SAME rock plates and crack pattern, nearly cold and sinking. Dark grey rock with black cracks, the faintest red in two or three cracks, dark water seeping up between the plates near the edges, a few plates tilted and going under.

### After generating

1. Make it seamless top to bottom: offset it by half its height and paint out the seam.
2. Add the alpha fade on the left and right edges, or ask for it on a magenta background and key it.
3. Save as WebP (quality about 85).
4. The renderer (`crust()` in `apps/client/src/overworld/render.ts`) lays it as a textured strip like a bridge deck, picking the stage from the crust's `expires`. Without the files it falls back to flat rock and ember cracks.
