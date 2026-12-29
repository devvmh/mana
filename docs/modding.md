# Modding factions

A faction is **one folder with one file**: `packages/engine/src/factions/<id>/faction.json`. The file holds the faction's whole identity:

- its name and blurb;
- every unit and building, with all their numbers;
- its starting army;
- its Hell traits.

There's no code in it. The rules live in the engine as a shared **vocabulary** (keywords, roles, Hell traits) that every faction draws from. So a new faction is a new combination of existing abilities and numbers, and any faction can use any ability.

```
packages/engine/src/factions/
  faction.schema.json   ← JSON Schema, for editor autocompletion and checking
  schema.ts             ← the zod schema and loadFaction (the validator)
  index.ts              ← the registry
  concord/   faction.json  README.md
  cinder/    faction.json  README.md
  tidecourt/ faction.json  README.md
```

## Adding a faction

1. Copy a folder, for example `cp -r concord myfaction`, and change `id` in `faction.json` to `myfaction`. The id must match the folder name.
2. Edit the units, buildings, start and Hell traits. Unit and building ids must be unique across _all_ factions, so prefix them (`my-spearman`).
3. Register it in `factions/index.ts`: import the JSON, add it to `FACTIONS`, and add it to `PLAYABLE_FACTIONS` to offer it in lobbies.
4. Run `npm test`. `loadFaction` checks the file against the schema and cross-checks it:
   - every unit a building trains exists;
   - upgrades point at real buildings;
   - there's exactly one Sovereign and at least one builder;
   - the starting army includes the Sovereign.

   It lists every problem at once. Tests also fail if a folder isn't registered.

5. See how it plays against the others: `npm run sim -- --mode match --matchups --games 20` (add `--map <id>` for another map: `river-delta`, `dry-highlands`, `twin-isles`, `lake-heart`, `deepwood`).

The `"$schema": "../faction.schema.json"` line at the top of each file gives you autocompletion and inline errors in editors that support JSON Schema, such as VS Code. If you change `schema.ts`, regenerate the schema with `npm run -w @mana/engine faction-schema`.

Runtime loading of mod files, so you don't have to edit the registry, is planned for milestone M12.

## The vocabulary

### Units

| Field                                             | Meaning                                                                                                                                                                                                                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `radius`, `hp`, `move`, `range`, `attack`, `cost` | Body size, health, movement per turn, edge-to-edge reach, base damage, and mana to train. A footman is about 12 / 15 / 180 / 6 / 5 / 5.                                                                                                               |
| `attackType`                                      | `melee`, `ranged`, `siege`, `magic` or `antiair`. Each has a multiplier against each armor type (see `DAMAGE_TABLE` in `overworld/roster.ts`).                                                                                                        |
| `armor`                                           | `light`, `heavy`, `air` or `structure`.                                                                                                                                                                                                               |
| `air`                                             | Flies. Ignores terrain, and only `ranged`, `magic` and `antiair` attacks can hit it.                                                                                                                                                                  |
| `domain`                                          | `ground` (land only), `naval` (water only) or `amphibious` (both). Nothing blocks amphibious units.                                                                                                                                                   |
| `bulky`                                           | `true` keeps the unit out of forests entirely.                                                                                                                                                                                                        |
| `vsBuildings`                                     | Siege power: damage to buildings and bridges is multiplied by this (default 1). Skyhold's units have 1.5, its Builders 8, the Pyromancer 2.                                                                                                           |
| `vsAir`                                           | Flak: the unit can hit fliers at this multiplier whatever its attack type (the Leviathan has 0.8).                                                                                                                                                    |
| `vsNaval`                                         | Hits anything on the water (ships, sea beasts, embarked units) at this multiplier whatever its attack type (the Thresher has 1.5).                                                                                                                    |
| `capacity`                                        | Carriers (`carry`): how many units fit aboard (default 1). No built-in faction fields a carrier now (land units embark instead), but mods can. Keyword `deck` (Fighting deck) lets those aboard attack from the carrier, which takes any strike back. |
| `sovereign`                                       | Exactly one per faction. If it falls, you lose.                                                                                                                                                                                                       |
| `builder`                                         | Can raise buildings.                                                                                                                                                                                                                                  |
| `trains`                                          | A mobile trainer: unit ids it can call up beside itself, as its action, at their plain cost. Thornwild's Elders and Tidecourt's Coral-shaper work this way.                                                                                           |

### Keywords (`keywords: [...]`)

| Keyword      | Effect                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dash`       | May attack, then keep moving with the movement it has left.                                                                                                                        |
| `escape`     | After attacking, gets a fresh half move.                                                                                                                                           |
| `fortify`    | Takes ⅔ damage if it didn't move last turn.                                                                                                                                        |
| `stiff`      | Never retaliates.                                                                                                                                                                  |
| `swarm`      | Strikes back at it deal at most 1 damage (a horde unit survives the counter-blow).                                                                                                 |
| `splash`     | Half damage to enemies within 70 of the target.                                                                                                                                    |
| `persist`    | A kill earns another attack.                                                                                                                                                       |
| `ambush`     | Its attacks never draw retaliation.                                                                                                                                                |
| `camouflage` | In a forest: only enemies within 80 can attack it, and its attacks draw no retaliation.                                                                                            |
| `burn`       | Leaves fire for two turns: any ground unit walking through it or ending a turn inside takes 2 damage (once a turn), friend or foe. A fire lands up to 30 from its aim, 45–75 wide. |
| `heal`       | An action instead of attacking: +4 HP to wounded friends within 110.                                                                                                               |
| `convert`    | An action: take over an enemy in range at 40% HP or less (never a Sovereign).                                                                                                      |
| `forage`     | An action in a forest: +0.5 Hell Food this turn.                                                                                                                                   |
| `rite`       | An action on a claimed rift site (10 mana): raises a second Gate-Shade. Enemy ground units ending a turn on it break it.                                                           |

### Buildings

| Field                           | Meaning                                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role`                          | `hall`, `barracks`, `aerie`, `granary`, `riftStone`, `riftAnchor`, `harbor` or `bridge`. Bots plan their build order by role, so give each role at most one building. |
| `buildTurns`                    | Owner turns to finish. `0` means start-only, like the Hall.                                                                                                           |
| `trains`                        | Unit ids it can train, one per turn.                                                                                                                                  |
| `foodBonus`, `foodCap`          | Extra Hell Food per turn, and extra Food cap in steps of 0.5 (a Granary is +0.5 and +1).                                                                              |
| `onRift`, `upgradeOf`, `anchor` | Rift Stone and Rift Anchor mechanics: built on a rift site, built as an in-place upgrade, opens a second Hellgate.                                                    |
| `onWater`                       | Must be built on open water, the whole footprint afloat. Needs an amphibious builder.                                                                                 |
| `coastal`                       | Must be on the shore. Needed to launch `naval` units.                                                                                                                 |
| `bridge`                        | Placed on water and spans to the nearest banks. Armies cross it, ships can't pass under it, and units on it drown if it falls.                                        |
| `nearWater` / `nearForest`      | Must be built with water / a forest within this distance of its edge (Granaries use 150 each).                                                                        |

### Start army slots

Each `start.army` entry is `{ "defId", "dx", "dy" }`, an offset from the seat's start, mirrored for the other seat. Add `"forest": true` to start that unit in the forest on your half nearest the enemy instead (Thornwild's Treewalker does this). It falls back to the offset if that half has no usable forest.

### Art (`art/<id>.svg`)

Put a picture for any unit or building in the faction's `art/` folder, named after its id (`art/thorn-wolfkin.svg`). The client picks it up at build time; anything without one keeps its placeholder glyph.

- **Canvas:** a square `viewBox="0 0 64 64"`, transparent background, the subject centred and filling most of the square.
- **Style:** bold flat shapes with a dark outline (about 2 px at that size), so it still reads at 20–40 px on screen. It's drawn on a dark token ringed in the owner's colour, so don't use team colours for ownership.
- **Where it shows:** on the map (units on round tokens, buildings on rounded tiles), in the details card, and in the encyclopedia.

### Faction-wide

| Field         | Meaning                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `buildings`   | Can be empty. A faction with no buildings needs units that `trains`, and can leave out `start.hall`.                                                   |
| `claimsRifts` | Units claim rift sites by standing on them at the start of your turn. A claim lasts until an enemy ground unit ends a turn on it. It enables the Rite. |
| `stride`      | Terrain the faction's units cross at full speed: `forest` (others pay double) and/or `beach`, the land within 40 of water (others pay half again).     |
| `embark`      | Where its land units take to the water, for 1 mana: `bridge` (default: standing on one of its own bridges) or `anywhere` (any shore, like Thornwild).  |

There's no Overworld income field: **all mana comes from Hell** (harvest and gate-overrun bursts).

### Hell traits (`hell: {...}`)

| Trait           | Effect                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `delverMove`    | Delvers move this far (Light-footed). `null` is the default of 1.                                       |
| `hellsworn`     | Units draw half the attraction (rounded down) while unhurt, and double it while Bloodied.               |
| `offering`      | Wardens can sacrifice themselves to put +5 Heat on a hex up to 3 away.                                  |
| `wanderingGate` | Gates are Gate-Shades that move 1 hex a turn. An overrun one re-forms at home 2 rounds later.           |
| `cleansing`     | Cleanse adjacent Husks with no Heat. Delvers wash away 1 Heat per demon phase and drain 1 Sin per turn. |

New abilities, such as a new keyword, role or trait, need engine code. Add the rule in the engine, add the name to the enum in `schema.ts`, regenerate the schema, and describe it here.
