# Mana — Game Design

Working title: **Mana** (rename freely). Turn-based strategy inspired by the _feel_ of classic fantasy RTS — four elemental factions, a single magical resource, monarch-kill victory — with an original twist: **every turn, you also play a short, dangerous game in Hell to harvest the mana you spend above.**

This document is structured around Raph Koster's "Game design is simple, actually" (2025): we define the _problems_ the player solves, the _toys_ they're built from, the _loops_, the _feedback_, how situations _vary and escalate_, how the loops _chain into an economy_, and only then the _dressing_ and _audience_.

---

## 1. The fun: what are players learning to predict?

Koster: fun is "making progress on prediction." So the design question is: _what does a player get better at predicting over many matches?_

| Layer            | What the player learns to predict                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overworld**    | Where the opponent will be next turn, given their unit ranges and movement. Which engagements trade favourably. When the opponent's economy will let them strike.                                                                                                   |
| **Hell**         | Where the demons will go, both on the demon phase right after your turn (which you can see) and on the one after your opponent's turn (which you can't). How far you can push before the risk catches up. How to make the demons hurt your opponent instead of you. |
| **Between them** | How much to invest below vs. above. When your opponent's Hell economy is about to collapse, or boom.                                                                                                                                                                |

The distinctive skill, the one no other game teaches exactly, is **reading demons**: semi-predictable monsters driven by visible rules, plus a bit of hidden randomness, that every player can see and manipulate.

## 2. Problems and toys

A toy is rules with no goal. We build each layer as a toy first and add goals second. That's also the roadmap order (see `roadmap.md`).

### Toy A: The Overworld (continuous space, no grid)

- Units are circles on an open 2D field. No squares and no hexes.
- Each unit has a **move radius**, an **attack range**, and a **footprint**. Both radii are drawn as rings when selected.
- Terrain is polygons: open ground, water, forest (double cost for land units), and beaches, the land within 40 of water (half again). Land units can walk right down to the waterline, their edge a little in the water (6). Thornwild strides forests and Tidecourt strides beaches at full speed (and swims at double speed); bulky units (the Cinder Brute) can't enter forests at all. Fliers ignore terrain, crossing water freely, and melee attacks can't reach them. (Cliffs were tried and dropped.)
- On your turn each unit may **move** up to its move distance (path length, routed around obstacles), then **act** once: attack, build, train, or use an ability. Some unit keywords bend this order (§6.1).
- The toy is satisfying on its own: you're positioning circles relative to other circles' rings. The core verb ("where do I stand?") meets endless situations, which passes Koster's test for a non-shallow core loop.

### Toy B: Hell (hex grid)

- A small hex map (radius ~7, ~170 hexes) shared by all players. Each player has a **Hellgate** near the edge.
- **Mana wells** sit on hexes. Shallow wells near the gates are weak; deep wells toward the centre are rich.
- **Demons** are huge, slow, unkillable monsters that roam the map following visible rules.
- Each turn your gate receives a fixed ration of **Food**, which is what you spend to send cheap units down: **Delvers** harvest and **Wardens** fight.
- The toy on its own: place units, watch demons react, adjust. Even with no opponent and no goal, poking the demons is interesting. That's the test for M1.

### Goals added on top

- **Match goal:** destroy the enemy **Sovereign**, your faction's monarch unit in the Overworld.
- **Sub-goals:** Hell income (wells, gates, Food), map control (Rift Stones), army value, a second Hellgate.

## 3. Uncertainty: where depth comes from

Koster: "the more uncertainty, indeterminacy, ambiguity in your game, the more depth it will have." We place uncertainty deliberately:

| Source                                           | Where              | Kind                                                                                                                                                                           |
| ------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Opponent intent                                  | Overworld and Hell | Human: "figuring out how other humans think."                                                                                                                                  |
| **The second demon phase**                       | Hell               | You see exactly where demons are going on the phase right after your turn. The phase after your opponent's turn depends on what they do, so you only see the risk zone (§6.2). |
| Demon tie-breaks, wandering, and random arrivals | Hell               | Seeded randomness the clients never see.                                                                                                                                       |
| Fog of war (later milestone)                     | Overworld          | Hidden information.                                                                                                                                                            |

What is **not** uncertain: combat math. Overworld damage is deterministic and previewed before you commit. Players should lose because they misread the opponent or the demons, never because of a dice roll on a sure hit. This keeps the feedback clean (§5).

## 4. Loops

### Turn structure: demons act after every player turn (1v1), once a round (3–4 players)

```
Round N:   A's turn → Demon phase → B's turn → Demon phase
Round N+1: A's turn → Demon phase → B's turn → Demon phase …

A player's turn = collect income → Overworld phase → Hell phase
```

- **3–4 players (M11):** demons go **once a round, after all players**: `A B C D → Demon phase`. Four demon phases a round would be too many, and would make Hell drag.
  - **Seat fairness:** with one phase a round, the last player sees exactly what the demons will do, while the first has to guess through every other player's turn. The **first seat rotates each round** (`A B C D`, then `B C D A`, …), so everyone takes the blind seat and the informed seat equally. The sim checks whether that's enough, or whether early seats also need a small compensation.
  - Gate pressure, Heat decay, Husk emission and wanderer odds are tuned per demon phase, so they need retuning for one phase a round.
  - In 2v2, teammates sit apart (`A1 B1 A2 B2`), so a team's turns aren't back to back before the demons move.
- **The prediction game this creates:** when you end your Hell phase, you know exactly what the next demon phase will do (apart from hidden tie-breaks). Then your opponent acts and changes the board, and a second demon phase runs before you act again. Your units have to survive _both_: the one you can see, and the one you can only estimate.
- Income is collected at the **start** of your turn, from each Delver still alive on a (non-corrupted) well. You place harvesters, two demon phases go by, then you get paid.
- Player B gets a small starting-mana bonus to offset first-move advantage.
- **Hell is sequential**, not simultaneous. The A D B D rhythm only works with sequential turns, and it gives us the property we want ("I see what the demon will do, but not what my opponent will do"). Simultaneous Hell orders (`[A+B] D`) are kept as an engine option, so we can compare the two in simulation and playtests.

### Operational loops (moment to moment)

- **Overworld:** select unit → see move and attack rings → hover a destination to preview threats (enemy rings that would cover you), damage, and retaliation → commit → watch the result.
- **Overworld, multi-turn moves:** click beyond a unit's reach to give it a standing order (a dashed route to a flag). Unless cancelled, it walks on at the end of each of your Overworld phases until it arrives. A land unit whose flag is across water walks to where it can embark (its own bridge, or any shore for Thornwild), sails, lands and walks on. Units walk through friends but never stop on one: whoever is nearest its flag walks first, the rest find room beside the route, and a flag a friend has settled on moves to the nearest free spot.
- **Overworld, controls:** with a mouse, left-click selects and right-click acts (move, march, strike; or backs out of placing); left-drag draws a selection box and right-drag pans. On touch, tap selects and tap acts (a move wants a second tap to confirm), one-finger drag pans, and press-and-hold then drag draws a box.
- **Overworld, groups:** select several units (drag a box round them, with right-drag to pan; Shift+click to add or drop one; on touch, press and hold then drag, or "Select several" to make taps add units) and right-click (tap) ground to send them together (the `groupOrder` command). Each gets its own spot round the flag, in the group's shape closed up, front rank on the flag. They set off at once and keep together: nobody gets more than 100 ahead of the one furthest behind. Tap an enemy and everyone who can reach it strikes.
- **Hell:** select Delver → hover a hex to preview _how that move changes demon intent_ (intent arrows update live) → commit → repeat → end turn → watch the demons move.

Both follow Koster's look → hypothesise → poke → observe → update.

### Progression spiral (across a match)

- **Early:** shallow wells only. Demons are mostly far away. Learn the basics, scout.
- **Mid:** shallow wells can't fund your army, so you have to go deeper. Overworld skirmishes over Rift Stones and Food buildings. Hell fights start. Wells that have been drained hard start spawning Larvae (§6.3).
- **Late:** second Hellgates open closer to the centre. Heat from repeated fights makes Hell volatile. Gates get overrun, which pays out mana bursts but can summon demons into the Overworld. Cinder Throne may unleash its Pact.

### Progression spiral (across matches)

Players move up a ladder of heuristics that eventually stop working:

1. "Stay far from demons." This works until you starve.
2. "Go deep when the demons are far." This works until the demon phase after your opponent's turn, or a wanderer, arrives.
3. "Sit on the best well forever." This works until it spawns Larvae on you (§6.3).
4. "Bait demons with a cheap unit." This works until your opponent learns to counter-bait in the demon phase after their turn.
5. "Start fights _near the enemy's_ harvesters so the heat drags demons onto them." This is the Cinder Throne's playbook, which means everyone has to learn to read it.

## 5. Feedback

Koster's four needs, applied:

| Need                 | Overworld                                                                                                            | Hell                                                                                                                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What can I do?**   | Selected unit shows move ring, attack ring, and buttons for abilities it can use now. Units that can still act glow. | Reachable hexes are highlighted. Wells show their yield. Food available is shown, along with what it buys.                                                                                                                                                        |
| **Did I do it?**     | Movement animates along the path. Attacks have hit flashes and floating damage numbers.                              | Units slide hex to hex. Combat flashes.                                                                                                                                                                                                                           |
| **What changed?**    | HP bars, "unit lost" toasts, rings that update live.                                                                 | **Demon intent arrows** for the next phase, recomputed after every action. Heat shows as a glowing overlay on hexes. A well's Sin shows as dark cracks spreading across it.                                                                                       |
| **Better or worse?** | Damage _and retaliation_ previewed before committing. A threat overlay shows areas the enemy can hit next turn.      | **Per-unit danger badges:** 🔴 caught in the next demon phase (as shown by the intents), 🟠 in a demon's possible reach after your opponent's turn (within its sense radius and movement), ⚪ safe. Projected income ("+7 mana if nothing dies"). Gate seal pips. |

**There is no global meter.** Hell risk is read entirely off the map: where your units are, and how close they are to the demons and their intents. **Heat** (per hex and per unit, §6.2) and **Sin** (per well, §6.3) are the only accumulators, and both live on the map where they matter.

## 6. Systems detail

### 6.1 Overworld

- **Coordinates:** continuous floats in world units. A typical map is about 3000 × 2000. A typical move is 150–350 and a typical range is 60 (melee) to 400 (artillery).
- **Movement:** a path from A* over a visibility graph (around polygons inflated by unit radius). Path length must be ≤ move. Units can't overlap, and enemy units block.
- **Actions:** one per unit per turn, after moving, unless a keyword says otherwise.
- **Combat:** deterministic. `damage = attack × typeMultiplier[attackType][armorType]`, modified by keywords.
  - **Retaliation** (Polytopia-style): if the defender survives and the attacker is within the defender's attack range, the defender strikes back at reduced strength (×0.5). This makes the trade worth thinking about.
- **Attack types:** melee, ranged, siege, magic, anti-air. **Armor types:** light, heavy, structure, air, ethereal.
- **Unit keywords** (a small shared vocabulary, borrowed in spirit from Polytopia's unit skills; each unit has 0–3):
  - **Dash:** may attack _then_ move with any movement it has left.
  - **Escape:** after attacking, may move again (half move).
  - **Persist:** may attack again after a kill.
  - **Fortify:** +50% defence if it didn't move this turn.
  - **Stiff:** never retaliates (siege, casters).
  - **Ambush:** its attacks never trigger retaliation.
  - **Splash:** half damage to units within a small radius of the target.
  - **Heal:** action: restore HP to friendly units in a radius.
  - **Convert:** action: take control of a weakened enemy unit (expensive, rare).
  - **Hide:** invisible to enemies beyond a short range while in forest (needs fog of war).
- **Air:** ignores terrain. Only ranged, magic, and anti-air attacks can hit it.
- **Water:** naval units are restricted to water polygons. Amphibious units can use both.
- **Embarking:** any land unit (not fliers, swimmers or Sovereigns' sea beasts) can take to the water in its faction's boat, for **1 mana** (Thralls: free): standing on one of its own finished bridges (the boat sets off beside it), or, for Thornwild, from any shore. Embarking takes the rest of its move. Afloat it sails at a fixed **200**, behind a **heavy** hull (its own HP), and keeps its weapon and range, so archers shoot and Pyromancers burn from the water; it leaves on land what only works there (Fortify, Camouflage, calling up units, Rites, Foraging). It **lands** on any shore beside it, which also ends its move (it can still attack). Galleys, Rafts and the Thresher's saddle are gone: embarked units replaced them.
- **Fighting on the water:** the Thresher (Thornwild) hits anything on the water at ×1.5, and the Leviathan's siege hits heavy hulls at ×1.2 from 260 away, so the water still belongs to Tidecourt (and its amphibious army needs no boats).
- **Starting forces** are worth 20–30 mana, counting the Hall as 10 (the Sovereign is free): Skyhold a Hall, a Builder, 2 Spearmen and a Longbowman (31: the Longbowman is its anti-air, without which Cinder's Imps had a free hand); Cinder a Hall, a Builder, an Imp and 6 Thralls (25); Thornwild an Elder, 2 Thornspitters and a Treewalker (30). Tidecourt is 33 for now: a Hall, a Builder, 2 Reefguard and a Priest.
- **Rebuilding the Hall:** if your Hall is destroyed, your Sovereign can raise it again (3 mana, 2 turns).
- **Buildings** (all factions except Thornwild): placed anywhere valid with a circular footprint. A builder starts them, and they take N turns to complete (the builder must stay within range). They train units (cost mana, appear next turn) and give passive bonuses. Key economic buildings:
  - **Granary** (faction-flavoured name): +0.5 Food per turn to your Hell ration and +1 to your Food cap (the same as a gate). You can have at most 3. Tidecourt has no Granary: its Coral-shaper launches **Fishing Boats** onto whatever water it stands beside instead: unarmed naval units that give the same +0.5 Food and +1 cap while they live and can sail away from danger.
  - **Rift Anchor:** see §6.2 (second Hellgate).
- **Rift Stones:** usually **one per map, in the contested middle**, so the second Hellgate is a king-of-the-hill fight (River Delta carries it on a causeway between two lagoons). A player who has a unit within the stone's radius at the start of their turn, with no enemy present, controls it. Rift Stones give **no mana**: **all mana comes from Hell**. A Rift Stone is the only place a **Rift Anchor** (second Hellgate) can be built.
- **Sovereign:** a strong but irreplaceable unit that also builds. Losing it means losing the match. It gives no income: all mana comes from Hell.

### 6.2 Hell

- **Map:** hex, axial coordinates, radius ~7. Main Hellgates are at the edge, one per player and spaced evenly. **Wells:** shallow (1 mana, near gates), middling (2), deep (4, near the centre, where the demons start). **Rift sites** are hexes partway in, each linked to one Overworld Rift Stone.
- **Food:** each of your gates receives a fixed Food ration at the start of your turn. You start with **2** and your main gate gets **1** a turn; each Granary adds +1. Unspent Food carries over, up to a cap of 8, and each Granary raises the cap by 2. Food is the _only_ cost of Hell units, so how much you can field in Hell is set by how much you've invested above.
  - **Solo Hell sandbox:** much leaner. You get **8 Food to start and 8 more at the start of turn 10**, with no per-turn ration, so every unit you send down counts.
- **Units** (common to all factions, with faction twists in §8):
  - **Delver:** 2 Food, HP 2, move 1. Harvests the well it stands on. Can't attack.
  - **Warden:** 3 Food, HP 4, move 2, attack 2 (adjacent).
  - The cap on Hell units is **5 per open gate**.
- **Spawning:** at any of your open gates during your Hell phase. A unit spawned this turn can't act.
- **Combat:** Wardens attack adjacent enemy units (including Husks and Larvae). Deterministic. No retaliation in Hell. Keep it simple.
- **Second Hellgate (the big investment):** build a **Rift Anchor** on a Rift Stone you control (expensive: ~40 mana, 3 turns). It opens a gate at the linked rift site in Hell, _closer to the deep wells_, with its own +0.5 Food a turn, +1 Food cap and +5 unit cap, the same as the main gate. (Food: a flat cap of 3, then +0.5 a turn and +1 cap per gate held, plus Granaries and Fishing Boats.) If the Anchor is destroyed in the Overworld, that gate collapses. (Units already in Hell stay.) This ties the two maps together: fighting over Rift Stones above decides who gets the deep Hell real estate.

#### Heat (attraction, per hex and per unit)

- A combat on a hex adds **+4 Heat** to that hex and **+1** to each adjacent hex.
- A unit that attacked or was attacked becomes **Bloodied** until the end of its owner's next turn: +2 attraction wherever it goes.
- Husks (corrupted units) emit +1 Heat per demon phase on their hex.
- Hex Heat decays by 1 each demon phase.
- **Attraction(hex) = (units on the hex that moved or are harvesting) + hex Heat + Bloodied bonuses + a little for Sin and Larvae.** That's all of it. It's visible, local, and readable.

#### Demons

- 2 **Resident** demons in a 1v1 plus the occasional **Wanderer**. Residents have a **starting position** near the centre (by the deep wells) but **no lair**: they roam wherever their noses lead, with a **gentle pull home**: a target's pull fades by 0.35 for each hex it lies more than 2 from the demon's start, and an idle demon far from its start usually drifts back. A deep-well harvest still draws one from anywhere. (Added after the solo Hell sim: free-roaming demons cut harvest from 26 to 16; the pull brings it back to about 23.) A slain Overworld demon that came out of Hell returns to its starting position.
- **Stillness:** a unit that neither moved, spawned, fought nor cleansed on its owner's latest turn has **no scent of its own** (Heat and Bloodied still give it away). A harvesting Delver always smells: the well gives it away.
- **Sin and Larvae** draw demons a little: +1 attraction for every 4 Sin on a well, and +2 for a Larva. A demon eats a Larva beside it if there's nothing better.
- **Scent:** a Delver harvesting a clean well is more attractive by the well's yield − 1 (deep well: +3, so attraction 4). Strong scents carry: for every point of attraction above 2, a demon notices it 3 hexes farther away (`scent` tuning). A deep-well harvest is noticed from 10 hexes, so expect a visitor, unless something more enticing, like fresh Heat, is closer to the demon. Heat and Bloodied units carry the same way. (Added after playtesting: big harvests were too safe.)
- **Solo play (the M1 sandbox)** runs 2 demon phases after each turn, the second standing in for the opponent's turn.
- **Demon phase, per demon** (this runs after _every_ player turn):
  1. **Sense:** look at all hexes within sense radius 4.
  2. **Move or strike, never both.** If a noticed unit (or failing that, a Larva) is already beside it when the phase begins, and it didn't move earlier this turn, it **strikes**. Otherwise it moves. So a demon that walks up to you always gives you a turn to get away. (Added after playtesting: moving a Warden or a Delver past a demon was a death sentence.)
  3. **Choose a target** (when moving): the hex with the highest attraction it notices, with ties broken by distance and then by hidden seeded RNG. Heat or Sin with nothing to eat stops interesting it once it has sniffed it up close. If nothing is sensed, it wanders (a random step, never idling beside a gate). A wanderer keeps heading for its exit edge.
  4. **Move** 1 hex toward the target.
  5. **Catch** (when striking): the demon grabs **the single most attractive noticed unit beside it**. Every other unit gets away this time.
     - If that unit is standing **on a well**, it's **corrupted**: it becomes a neutral **Husk** on that hex. A Husk blocks the well's harvest, emits Heat, and has to be killed (HP 3) by a Warden, which generates more Heat. Tidecourt can cleanse it instead.
     - If it is **not on a well**, it's **devoured** (destroyed).
  6. **Batter gates:** a striking demon (one that starts the phase beside a gate and doesn't move) takes 1 Seal off it (see below).
- **Wanderers:** each demon phase there's a 5% chance (rising 1% per phase with no wanderer, reset on arrival) that a wanderer tears in at a random edge hex, crosses the map toward the opposite edge, and leaves. **Only one wanderer at a time:** none stir while one is crossing. A wanderer boxed in for 2 demon phases in a row fades back out through the rift. Wanderers telegraph one phase ahead (a "rift crack" on the entry hex).
- **Intent display:** each demon's projected move for the _next_ demon phase is drawn as an arrow. A demon about to strike gets a red outline round the hexes it strikes. A moving one gets an orange outline round where it will end up beside: it could strike there the phase after. It's recomputed after every action. Hidden RNG means a tie can resolve differently from what's shown, and ties are marked with a "?". Unit badges: red = caught next phase; orange = a demon will be beside it.
- **Demons can't be fought in Hell.** Later (long-term roadmap): very expensive faction abilities to repel or banish one for a round.

#### Gate Seal and overrun

- Each gate has **3 Seal**. It regains 1 Seal at the start of your turn if no demon is adjacent to it.
- At 0 Seal the gate is **overrun**:
  - You immediately gain a **big mana burst** (~25 mana: the energy of the breach).
  - The gate is closed. A main gate reforms after 2 rounds. A Rift Anchor gate is destroyed and its Anchor shatters.
  - **A demon breaks into the Overworld** near the gate's owner: by their Rift Anchor for a second gate, or a little way out from their start (towards the middle) for a main gate. See §6.4.
- This is a deliberate dilemma: a player who's losing may _let_ a gate fall for the mana, at the cost of unleashing a demon near their own territory.

### 6.3 Backpressure: success attracts trouble

Snowballing is the main risk in a two-economy game, where whoever's richer in Hell builds a bigger army, takes more Rift Stones, and gets richer still. Like creepers turning up wherever the player is busiest, success itself should breed danger. Every mechanism below is local and visible on the map:

1. **Sin (per well):** each time a well pays out, it gains Sin equal to its yield. At **12 Sin** the well hatches a **Larva** on or next to it, and Sin resets. Sin drains 1 per round when the well isn't harvested. A deep well that's milked every turn hatches a Larva every 3 turns. A shallow one almost never does.
   - **Larva** (plural Larvae): a lesser demon. HP 3, move 2, attack 2 vs adjacent units. It follows the same sense/target rules as demons (sense radius 3) and acts in demon phases. Unlike demons, it can be killed by Wardens, but that fight creates Heat.
2. **Crowds draw demons:** attraction counts units, so the player with the most units in Hell is the most visible.
3. **Food is fixed:** mana alone can't buy a Hell army. Food comes from buildings, which are capped, and from second gates, which are expensive and fragile.
4. **Overrun is catch-up:** the player whose gate gets battered gets a mana burst.
5. **Watch it in simulation:** the sim harness measures how much a mana lead at round 10 predicts the winner (tech-design §9). If that number gets too high, we tune the levers above.

### 6.4 Demons in the Overworld

- Overworld demons (the **Risen Demon**: radius 28, HP 40, attack 10 melee with Splash, move 150) are hostile to everyone. After each turn of the player who released it, it smashes the nearest unit or building within its sense range (450), moving in if it has to. Otherwise it lumbers toward the largest army nearby.
- Unlike in Hell, they can be killed in the Overworld. A demon that was dragged out of Hell (the Pact) returns to its starting position in Hell when killed; one raised by an overrun simply dies.
- Sources: gate overruns (§6.2) and the Cinder Throne's **Pact of Embers** (§8).

## 7. Games made of games: the economy map

```
                ┌─────────────── mana ────────────────┐
                │                                     ▼
 [HELL: harvest wells] ◄── 2nd gate (Rift Anchor) ── [OVERWORLD: hold Rift Stones]
   ▲     │    │                                        ▲        │
 Food  Heat  Sin→Larvae                      units/buildings
   │     ▼    ▼                                        │        ▼
   │   losses, Husks                             train army ─► kill Sovereign (WIN)
   │                                                   ▲
   └──── Granaries (Overworld buildings) ──────────────┘
   overrun ─► mana burst + Overworld demon
```

- **Stocks:** mana and Food (per player), Hell units, Overworld army, Rift Stones held, Heat (per hex), Sin (per well), Seal (per gate).
- **Flows:** wells → mana (risky). Mana → Overworld units and buildings. Granaries → Food → Hell units. Rift Stones → the right to build an Anchor (no mana), and Anchors → second gate. Fights → Heat → demon attention → losses. Harvest → Sin → Larvae.
- **Cross-pressure:** winning above (Rift Stones, protecting Granaries and Anchors) expands your Hell economy. Raiding enemy Granaries and Anchors starves their Hell. Each layer is a lever on the other.

## 8. Factions

Each faction has an Overworld identity _and_ a Hell twist, so the asymmetry reaches the novel layer as well.

### Skyhold Concord: good, air-first, with solid support

- **Fantasy:** knights of the high cliffs: gryphon riders, wind-callers, sky barges. Their ground and river troops are reliable, if unremarkable.
- **Overworld:** down to earth, fortified, good builders: solid line infantry and archers behind walls. Air is their element (gryphons: fast, long move radius, fragile vs. anti-air), but not their whole story. On the water its infantry and archers embark from its bridges: competent, but not specialists.
- **Sample roster:** Sovereign (the High Warden: Fortify, can fly briefly), Spearman (Fortify), Longbow, Gryphon Rider (Dash, Escape), Wind-Caller (pushes units back). Its land units embark from on its bridges and piers to fight from the water.
- **Hell twist (_Light-footed_):** Delvers move 2 instead of 1. Concord can scramble away from demon intent and reach deep wells for a single turn, then retreat.

### Tidecourt: good, water

- **Fantasy:** a coral kingdom of tide-priests, leviathan-riders, and amphibious guards.
- **Overworld:** dominant on water, with amphibious infantry that is strong near shorelines and weaker inland. Healers.
- **Sample roster:** Sovereign (the Tide Queen, amphibious, Heal), Reef Guard (amphibious, Fortify), Harpooner (anti-air ranged), Tide-Priest (Heal, Stiff), Leviathan (sea-beast siege: amphibious, crawls ashore at a quarter speed, Splash), Mist Skiff (Carry), Siren (Convert).
- **Hell twist (_Cleansing_):** a Tidecourt unit next to a Husk can spend its action to **cleanse** it, removing it with no combat and no Heat. Their Delvers also wash away 1 extra Heat per demon phase from the hex they stand on, and make **no Sin** when they harvest (they drain 1 a turn from their well instead), so a peaceful Tidecourt never hatches Larvae.

### Cinder Throne: evil, fire

- **Fantasy:** a volcanic tyranny. Imps, flame-bound soldiers, fire elementals, pyromancers. They have bargained with Hell before.
- **Overworld:** aggressive and short-ranged. **Burn:** ground fire zones that damage units ending their turn inside them, which shapes the continuous-space battlefield. Imps give fragile, fast air harassment.
- **Sample roster:** Sovereign (the Ash Tyrant), Cinder Thrall (2 for 1 mana, 2 HP, attack 4: dies to anything, but a horde hits hard; Persist, Swarm: a strike back at it deals at most 1), Pyromancer (area burn, Splash, Stiff; its fire is unruly, landing up to 30 off its aim at a radius of 34–56; it only takes on dry land, not on water, the sand along a shore or bridge decks (a strike there still hurts; bridges don't burn, though one strike destroys a bridge), and it burns Cinder's own ground units too, so careless Pyromancers roast their Thralls), Imp (fast air, Ambush), Magma Brute (heavy), Raft (naval, a weak fixed attack, carries 5; launched from a bridge or pier), Salamander (amphibious via lava-steam: 15 HP, attack 6, heavy, 3 mana from the Forge; walks and swims at the same speed, and its bite does ×1.5 to anything on the water; the open water it crosses hardens behind it into a lava crust anyone can walk and ships can't pass, which sinks after 3 of its owner's turns or when broken (3 HP), so Cinder's army can follow it to islands).
- **Hell twist (_Hellsworn_):** Cinder units count as half attraction (rounded down) when they aren't Bloodied, so demons notice them less. But **Bloodied Cinder units count double**: once they fight, their burning blood draws demons twice as hard as anyone's. Their Warden ability, **Offering**, sacrifices the Warden to put **+5 Heat** on a hex within 3. This is a lure. Weaponising demons against the opponent is the Cinder skill ceiling.
- **Endgame power (_Pact of Embers_)**: needs a finished **Rift Anchor** (Cinder's top-tier building for now; an Obsidian Spire may replace it) and a demon within 2 hexes of one of Cinder's open Hellgates. For 15 mana, that demon is dragged out of Hell. It disappears from the Hell map, clearing the way for Cinder harvesters, and appears in the Overworld at the Anchor **under Cinder control for 3 turns**. One at a time. After that it breaks free and becomes a hostile Overworld demon (§6.4) that will happily turn on Cinder's own army. Getting a demon close to your own gate (and risking an overrun) is the setup, and aiming the 3 turns is the payoff.

### Thornwild: chaotic, wilderness, no buildings

- **Fantasy:** feral clans, beast-shapers, walking groves. Nothing they make stays in one place.
- **Overworld:** **no buildings at all.** Units are trained by mobile **Elders**: wandering trainer units that can each train one unit per turn within a short radius, at the normal cost, anywhere on the map. Thornwild has no base to raid, but losing an Elder hurts badly.
- **No-building economy:** instead of Granaries, an Elder can spend its action to **Forage** in a forest (+0.5 Food this turn). Instead of a Rift Anchor, the Elder Mother can perform a costly **Rite** at a held Rift Stone that raises a second Gate-Shade.
- **Sample roster:** Sovereign (the Elder Mother, also a trainer), Elder (trainer), Wolfkin (fast melee, Dash, Persist), Thornspitter (ranged, Hide), Treewalker (slow heavy, Fortify, **Camouflage**), Stormcrow (air scout, Escape), Thresher (river shark: fast, water only, ×1.5 against anything on the water). Its land units embark from **any shore**, not just a bridge.
- **Treewalkers and the forest:** a Treewalker starts hidden at a random wooded spot on its own side, within 600 of its start (the same spot, mirrored, for either seat). Thornwild starts in a wood laid at its map start, and Tidecourt in a pond, so every side starts the same distance from the enemy. **Camouflage:** in a forest, only enemies within 80 can attack it (archers can't pick it off from range), and its attacks from a forest draw no retaliation (a forest ambush). Until fog of war arrives (Hide), camouflaged units are drawn faded and leaf-ringed, but both players can see them.
- **Hell twist (_Wandering Gate_):** the Thornwild Hellgate is a **Gate-Shade** unit that moves 1 hex per turn. It can follow the good wells, but demons can batter it too. If it's overrun, it reforms at the edge after 2 rounds.

## 9. Variation and escalation

- **Map variety:** Overworld maps vary the land/water ratio, the chokepoints, and the Rift Stone placement. Six maps so far:
  - **River Crossing** and **River Delta:** a river or lagoon through the middle, with fords.
  - **Dry Highlands:** no water at all. No Harbors, Fishing Boats or Granaries; Tidecourt fights on land alone.
  - **Twin Isles:** two small islands in open sea, too far apart to bridge. The war is fought by fliers and ships, plus whatever can swim or embark (from a pier, for factions that need a bridge).
  - **Lake Heart:** a great lake in the middle, with the one rift on an islet at its heart (a bridge reaches it).
  - **Deepwood:** forest everywhere but for clearings joined by trails, with two lake glades, two forest ponds and a creek feeding each lake. Brutes keep to the clearings and trails.
- **Hell variety:** Hell maps vary the well layout, the number of demons and where they start, and where gates and rift sites are.

- **Situation generators:** wanderers (random), Larvae (driven by harvesting), opponent faction (four very different pressure patterns), and the match phase (early, mid, late, §4).
- **Escalation inside a match:** income needs rise faster than shallow wells provide, so everyone is pushed toward the demons over time. Heat accumulates as both sides fight more. Sin accumulates on the best wells. Second gates move the fight inward.
- **Later rule variants** (the "Ms. Pac-Man" levers): more demons, a demon that hunts Bloodied units across the whole map, a Hell that shrinks each round, team games with a shared Hell, simultaneous Hell turns.

## 10. Pacing and balance

- **Rising sine wave:** quiet early Hell → a first demon scare (a wanderer, a Larva, or a mid-game push) → a breather while you rebuild → bigger late-game fights, overruns, and Overworld demons. Wanderer odds rise when nothing has happened, so long lulls are self-correcting.
- **Match length target:** 20–30 rounds, about 30–45 minutes hot-seat or online at a brisk pace. Async play is supported, so turns can be hours apart.
- **Turn length target:** Overworld 1–3 minutes, Hell 20–60 seconds. Hell is intentionally the _smaller_ game: a punchy, tense coda to every turn. Demon phases animate quickly (2–4 seconds) and can be skipped.
- **Balance levers (all data-driven):** well yields, Food ration, unit costs, demon sense radius and speed, Heat amounts, Sin threshold, Seal, overrun burst, wanderer odds, second-gate bonuses.
- **Balance method:** headless simulation of thousands of bot-vs-bot games per tuning change (tech-design §9), followed by human playtests.
- **Difficulty for newcomers:** AI difficulty levels, and an optional "demon tutor" overlay that explains why a demon chose its target.

## 11. Problem catalog: what we're borrowing

Koster: "Steal them." The problems inside this game and where they come from:

| Problem                                            | Borrowed from                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| Positioning relative to ranges in continuous space | Tabletop wargames (Warhammer-style measuring), skirmish games        |
| Retaliation-aware attacks, unit keyword abilities  | The Battle of Polytopia                                              |
| Telegraphed enemy intent you can manipulate        | Into the Breach                                                      |
| Push-your-luck harvesting                          | Push-your-luck board games (Can't Stop, Incan Gold)                  |
| Success spawns danger near you                     | Minecraft's creepers and mob spawning, the "director" in Left 4 Dead |
| Shared hostile neutral that everyone steers        | Lure mechanics in board games and the AI "aggro" of MMOs             |
| Mobile production base                             | Nomadic factions in strategy games, mobile HQ units                  |
| Monarch-kill victory                               | Chess, classic fantasy RTS                                           |
| Two linked economies                               | Value chains (Lost Garden), dual-board games                         |

## 12. Dressing and experience

- **Tone:** heroic fantasy above, oppressive horror below. The Overworld is bright and saturated, with clean ring UI. Hell is dark red and black with smoke, the demons are enormous silhouettes, and the UI sounds are low and heavy.
- **Consistency check:** dressing must not contradict systems. Demons must _look_ like they are sensing (a sweeping eye or a heat-shimmer cone) so their attraction rules feel diegetic. Heat looks like blood and embers seeping into the hex, which reads as "noise demons hear." Sin looks like a well darkening and cracking, with something moving inside.
- **Stories players tell:** "I baited the demon onto their deep well with a single Offering and they never recovered." "I let my gate fall for the mana, and the demon that came through ate their army instead of mine." The game should generate those, rather than tell a scripted story. Light faction lore only.
- **Art plan:** start with geometric placeholders (circles, hexes, faction colours, simple icons). Upgrade to sprites later.

## 13. Motivations and pillars

**Audience:** strategy players who like readable, deterministic tactics (Into the Breach, Polytopia, chess-like games, classic RTS fans who'd like to play at a slower pace), and friends who play async over days.

**Pillars:**

1. **Read the map, not a meter.** All risk is visible in positions, rings, intents, and on-map accumulators.
2. **Two worlds, one economy.** Every decision above or below changes the other.
3. **Demons are a shared weapon.** Nobody controls them (except Cinder, briefly). Everyone can steer them.
4. **Success attracts trouble.** Leaders face more pressure than trailers.
5. **Asymmetric but legible.** Four factions that play differently, each explainable in one sentence.
6. **Short turns, long games.** Brisk hot-seat, comfortable async.

**Out of scope (for now):** real-time play, campaigns and story mode, unit veterancy, tech trees deeper than buildings that unlock units, and more than 4 players.

## 14. Open questions to playtest and simulate

- **Sequential A D B D (default) vs simultaneous `[A+B] D` in Hell:** both are engine options, compared in simulation and playtests.
- **Demon tempo:** with one demon phase per player turn, is 1 hex per phase right? Should demon speed scale with the number of players?
- **Catch rule:** is "1 catch per demon per phase, corrupted if on a well, otherwise devoured" too forgiving or too punishing?
- **Sin:** is a threshold of 12 right? Should Larvae hatch next to the well or target the harvester directly?
- **Overrun:** how big a burst, and where exactly does the Overworld demon appear?
- **Snowballing:** target from simulation: a mana lead at round 10 should predict the winner less than ~65% of the time.
