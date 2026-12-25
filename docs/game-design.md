# Mana RTS — Game Design

Working title: **Mana RTS** (rename freely). Turn-based strategy inspired by the *feel* of classic fantasy RTS — four elemental factions, a single magical resource, monarch-kill victory — with an original twist: **every round, you also play a short, dangerous game in Hell to harvest the mana you spend above.**

This document is structured around Raph Koster's "Game design is simple, actually" (2025): we define the *problems* the player solves, the *toys* they're built from, the *loops*, the *feedback*, how situations *vary and escalate*, how the loops *chain into an economy*, and only then the *dressing* and *audience*.

---

## 1. The fun: what are players learning to predict?

Koster: fun is "making progress on prediction." So the design question is: *what does a player get better at predicting over many matches?*

| Layer | What the player learns to predict |
|---|---|
| **Overworld** | Where the opponent will be next turn, given their unit ranges and movement. Which engagements trade favourably. When the opponent's economy will let them strike. |
| **Hell** | Where the demons will go, given what's on the map. How far you can push before the risk catches up. How to make the demons hurt your opponent instead of you. |
| **Between them** | How much to invest below vs. above. When your opponent's Hell economy is about to collapse, or boom. |

The distinctive skill, the one no other game teaches exactly, is **reading demons**: semi-predictable monsters driven by visible rules, plus a bit of hidden randomness, that both players can see and manipulate.

## 2. Problems and toys

A toy is rules with no goal. We build each layer as a toy first and add goals second. That's also the roadmap order (see `roadmap.md`).

### Toy A: The Overworld (continuous space, no grid)
- Units are circles on an open 2D field. No squares and no hexes.
- Each unit has a **move radius**, an **attack range**, and a **footprint**. Both radii are drawn as rings when selected.
- Terrain is polygons: open ground, water, forest (slows ground units), cliffs (block ground units). Air units ignore terrain.
- On your turn each unit may **move** up to its move distance (path length, routed around obstacles), then **act** once: attack, build, train, or use an ability.
- The toy is satisfying on its own: you're positioning circles relative to other circles' rings. The core verb ("where do I stand?") meets endless situations, which passes Koster's test for a non-shallow core loop.

### Toy B: Hell (hex grid)
- A small hex map (radius ~7, ~170 hexes) shared by all players. Each player has a **Hellgate** near the edge.
- **Mana wells** sit on hexes. Shallow wells near the gates are weak; deep wells toward the centre are rich.
- **Demons** are huge, slow, mostly unkillable monsters that roam the map following visible rules.
- Players send cheap units down to Hell: **Delvers** harvest and **Wardens** fight.
- The toy on its own: place units, watch demons react, adjust. Even with no opponent and no goal, poking the demons is interesting. That's the test for M1.

### Goals added on top
- **Match goal:** destroy the enemy **Sovereign**, your faction's monarch unit in the Overworld.
- **Sub-goals:** income (mana per round), map control (Rift Stones), army value.

## 3. Uncertainty: where depth comes from

Koster: "the more uncertainty, indeterminacy, ambiguity in your game, the more depth it will have." We place uncertainty deliberately:

| Source | Where | Kind |
|---|---|---|
| Opponent intent | Overworld and Hell | Human: "figuring out how other humans think." |
| Demon tie-breaks, wandering, and random arrivals | Hell | Seeded randomness the clients never see. |
| Fog of war (later milestone) | Overworld | Hidden information. |
| Order interaction | Hell | You act knowing the demon intents *now*. Your opponent's actions after you can change them. |

What is **not** uncertain: combat math. Overworld damage is deterministic and previewed before you commit. Players should lose because they misread the opponent or the demons, never because of a dice roll on a sure hit. This keeps the feedback clean (§5).

## 4. Loops

### Turn structure (1v1; scales to 4)
```
Round N
  Player 1: Collect income → Overworld phase → Hell phase
  Player 2: Collect income → Overworld phase → Hell phase
  (… players 3, 4 in team games, later)
  Demon phase: all demons move and feed. Clamor decays.
Round N+1 …
```
- Income is collected at the **start** of your turn, from each Delver that is *still alive on a well*. So you place your harvesters, then the demons move, then you get paid. That's the risk window.
- Player 2 gets a small starting-mana bonus to offset first-move advantage.

### Operational loops (moment to moment)
- **Overworld:** select unit → see move and attack rings → hover a destination to preview threats (enemy rings that would cover you) and damage → commit → watch the result.
- **Hell:** select Delver → hover a hex to preview *how that move changes demon intent* (intent arrows update live) → commit → repeat → end turn → watch the demons move.

Both follow Koster's look → hypothesise → poke → observe → update.

### Progression spiral (across a match)
- **Early:** shallow wells only. Demons are mostly far away. Learn the basics, scout.
- **Mid:** shallow wells can't fund your army, so you have to go deeper. Overworld skirmishes over Rift Stones. Hell fights start.
- **Late:** large armies above, and Hell gets crowded, which draws demons. The clamor from many fights makes Hell volatile, and risky harvesting decides the game.

### Progression spiral (across matches)
Players move up a ladder of heuristics that eventually stop working:
1. "Stay far from demons." This works until you starve.
2. "Go deep when the demons are far." This works until a wanderer arrives.
3. "Bait demons with a cheap unit." This works until your opponent learns to counter-bait.
4. "Start fights *near the enemy's* harvesters so the clamor drags demons onto them." This is the Cinder Throne's whole playbook, which means everyone has to learn to read it.

## 5. Feedback

Koster's four needs, applied:

| Need | Overworld | Hell |
|---|---|---|
| **What can I do?** | Selected unit shows move ring, attack ring, and buttons for abilities it can use now. Units that can still act glow. | Reachable hexes are highlighted. Wells show their yield. |
| **Did I do it?** | Movement animates along the path. Attacks have hit flashes and floating damage numbers. | Units slide hex to hex. Combat flashes. |
| **What changed?** | HP bars, "unit lost" toasts, rings that update live. | **Demon intent arrows** recompute after every action. Clamor shows as a glowing overlay on hexes. |
| **Better or worse?** | Projected damage *before* committing. A threat overlay shows hexes or areas the enemy can hit next turn. | **Per-unit danger badges:** 🔴 inside a demon's projected reach this round, 🟠 inside a demon's sense radius, ⚪ safe. A projected income readout ("+7 mana if nothing dies"). |

**There is no global heat meter.** Hell risk is read entirely off the map: where your units are, and how close they are to the demons and their projected paths. The only "heat" is **Clamor**, which belongs to individual hexes and units (§6.2).

## 6. Systems detail

### 6.1 Overworld

- **Coordinates:** continuous floats in world units. A typical map is about 3000 × 2000. A typical move is 150–350 and a typical range is 60 (melee) to 400 (artillery).
- **Movement:** a path from A* over a visibility graph (around polygons inflated by unit radius). Path length must be ≤ move. Units can't overlap, and enemy units block.
- **Actions:** one per unit per turn, after moving (MVP). Possible later extension: move–act–move with the leftover distance.
- **Combat:** `damage = attack × typeMultiplier[attackType][armorType]`, deterministic. Retaliation: none in the MVP, so the attacker's advantage drives the positioning game. Possible later: melee counter-attack.
- **Attack types:** melee, ranged, siege, magic, anti-air. **Armor types:** light, heavy, structure, air, ethereal.
- **Air:** ignores terrain. Only ranged, magic, and anti-air attacks can hit it.
- **Water:** naval units are restricted to water polygons. Amphibious units can use both.
- **Buildings** (all factions except Thornwild): placed anywhere valid with a circular footprint. A builder starts them, and they take N turns to complete (the builder must stay within range). They train units (cost mana, appear next turn) and give passive bonuses.
- **Rift Stones:** fixed points on the map. A player who has a unit within the stone's radius at the start of their turn, with no enemy present, controls it. Each Rift Stone you control gives **+1 Hell unit cap** and **+1 mana per round**. This is the Overworld → Hell link (§7).
- **Sovereign:** a strong but irreplaceable unit that also builds. Losing it means losing the match. It provides +2 base mana per round, so a player wiped out in Hell can still claw back.

### 6.2 Hell

- **Map:** hex, axial coordinates, radius ~7. Hellgates are at the edge, one per player and spaced evenly. **Wells:** shallow (1 mana, near gates), middling (2), deep (4, near the centre and near **Demon Lairs**).
- **Units** (common to all factions, with faction twists in §8):
  - **Delver:** cost 3, HP 2, move 1. Harvests the well it stands on. Can't attack.
  - **Warden:** cost 5, HP 4, move 2, attack 2 (adjacent).
  - The cap on Hell units is `3 + Rift Stones held`.
- **Spawning:** at your Hellgate during your Hell phase. A unit spawned this turn can't act.
- **Combat:** Wardens attack adjacent enemy units (including Husks). Deterministic.

#### Clamor (attraction, per hex and per unit)
- A combat on a hex adds **+3 Clamor** to that hex and **+1** to each adjacent hex.
- A unit that attacked or was attacked becomes **Bloodied** for 2 rounds: +2 attraction wherever it goes.
- Husks (corrupted units) emit +1 Clamor per round on their hex.
- Hex Clamor decays by 1 each Demon phase.
- **Attraction(hex) = (number of units on hex) + hex Clamor + Bloodied bonuses.** That's all of it. It's visible, local, and readable.

#### Demons
- 2 **Resident** demons in a 1v1 (one per Lair) plus the occasional **Wanderer**.
- **Demon phase, per demon:**
  1. **Sense:** look at all hexes within sense radius 4.
  2. **Choose a target:** the hex with the highest attraction, with ties broken by distance and then by hidden seeded RNG. If nothing is sensed, a resident drifts around its Lair (random walk, leashed to 3 hexes from it). A wanderer keeps heading for its exit edge.
  3. **Move** up to 2 hexes toward the target.
  4. **Feed:** every unit on or adjacent to the demon (its "reach") is caught. A demon resolves up to **2 catches** per phase, in order of highest attraction first:
     - The first catch is **devoured** (destroyed).
     - The second is **corrupted**: it becomes a neutral **Husk** that stays on its hex. A Husk blocks that well's harvest, emits Clamor, and must be killed (HP 3) by a Warden, which itself generates Clamor.
- **Wanderers:** each Demon phase there's a 10% chance (rising 2% per round with no wanderer, reset on arrival) that a wanderer tears in at a random edge hex, crosses the map toward the opposite edge, and leaves. Wanderers telegraph one round ahead (a "rift crack" on the entry hex).
- **Intent display:** at all times, each demon's projected destination and reach for the next Demon phase is drawn as an arrow plus a red reach outline. It's computed from the current state and recomputed after every action. Hidden RNG means a tie can resolve differently from what's shown, and ties are marked with a "?".
- **Demons are not combat targets** in the MVP. Possible later: very expensive faction abilities to repel or banish them for a round.

**Why this works:** risk equals your units' position relative to the demons and the Clamor. Extending "too far" is self-explanatory, because deep wells are next to the Lairs. Fighting "too much" is self-explanatory, because fights leave Clamor that pulls the demons in. There's no abstract meter for players to learn.

## 7. Games made of games: the economy map

```
           ┌──────────────── mana ─────────────────┐
           │                                       ▼
   [HELL: harvest wells] ◄── Hell unit cap ── [OVERWORLD: hold Rift Stones]
     ▲        │                                     ▲        │
     │     Clamor/losses                        units/buildings
   spawn      ▼                                     │        ▼
   Delvers ◄─ mana pool ─────────────────────► train army ─► kill Sovereign (WIN)
              ▲
              └── Sovereign base income (+2) and Rift Stones (+1 each)
```
- **Stocks:** mana (per player), Hell units, Overworld army, Rift Stones held, Clamor (per hex).
- **Flows:** wells → mana (risky). Mana → units in both worlds. Rift Stones → Hell cap and a trickle of mana. Fights → Clamor → demon attention → losses.
- **Cross-pressure:** winning fights in the Overworld (Rift Stones) expands your Hell economy. Starving the enemy in Hell weakens their Overworld army. Each layer is a lever on the other.

## 8. Factions

Each faction has an Overworld identity *and* a Hell twist, so the asymmetry reaches the novel layer as well.

### Skyhold Concord: good, air-first, with solid support
- **Fantasy:** knights of the high cliffs: griffon riders, wind-callers, sky barges. Their ground and river troops are reliable, if unremarkable.
- **Overworld:** the best air in the game (fast, long move radius, fragile vs. anti-air). Solid line infantry and archers. River galleys are competent but not specialists.
- **Sample roster:** Sovereign (the High Warden, which can fly briefly), Spearman, Longbow, Griffon Rider, Wind-Caller (pushes units back), Sky Barge (air transport), River Galley.
- **Hell twist (*Light-footed*):** Delvers move 2 instead of 1. Concord can scramble away from demon intent and reach deep wells for a single round, then retreat.

### Tidecourt: good, water
- **Fantasy:** a coral kingdom of tide-priests, leviathan-riders, and amphibious guards.
- **Overworld:** dominant on water, with amphibious infantry that is strong near shorelines and weaker inland. Healers.
- **Sample roster:** Sovereign (the Tide Queen, amphibious), Reef Guard (amphibious heavy), Harpooner (anti-air ranged), Tide-Priest (heals), Leviathan (naval siege), Mist Skiff.
- **Hell twist (*Cleansing*):** a Tidecourt unit adjacent to a Husk can spend its action to **cleanse** it (removing it with no combat and no Clamor). Their Delvers also wash away 1 extra Clamor per round from the hex they stand on.

### Cinder Throne: evil, fire
- **Fantasy:** a volcanic tyranny. Imps, flame-bound soldiers, fire elementals, pyromancers. They have bargained with Hell before.
- **Overworld:** aggressive and short-ranged. **Burn:** ground fire zones that damage units ending their turn inside them, which shapes the continuous-space battlefield. Imps give fragile, fast air harassment.
- **Sample roster:** Sovereign (the Ash Tyrant), Cinder Thrall (cheap melee), Pyromancer (area burn), Imp (fast air), Magma Brute (heavy), Salamander (amphibious via lava-steam).
- **Hell twist (*Hellsworn*):** Cinder units count as half attraction (rounded down) when they aren't Bloodied, so demons notice them less. Their Warden ability, **Offering**, sacrifices the Warden to put **+5 Clamor** on a hex within 3. This is a lure. Weaponising demons against the opponent is the Cinder skill ceiling.

### Thornwild: chaotic, wilderness, no buildings
- **Fantasy:** feral clans, beast-shapers, walking groves. Nothing they make stays in one place.
- **Overworld:** **no buildings at all.** Units are trained by mobile **Elders**: wandering trainer units that can each train one unit per turn within a short radius, at a 25% mana premium, but anywhere on the map. Thornwild has no base to raid, but losing an Elder hurts badly.
- **Sample roster:** Sovereign (the Elder Mother, also a trainer), Elder (trainer), Wolfkin (fast melee), Thornspitter (ranged), Treewalker (slow heavy that hides in forest), Stormcrow (air scout).
- **Hell twist (*Wandering Gate*):** the Thornwild Hellgate is a **Gate-Shade** unit that moves 1 hex per round. It can follow the good wells, but it can be caught by demons too. If the Gate-Shade is devoured it reforms at the edge after 2 rounds.

## 9. Variation and escalation

- **Map variety:** Overworld maps vary the land/water ratio, the chokepoints, and the Rift Stone placement. Hell maps vary the well layout, the number of Lairs, and the gate spacing.
- **Situation generators:** wanderers (random), opponent faction (four very different pressure patterns), and the match phase (early, mid, late, §4).
- **Escalation inside a match:** income needs rise faster than shallow wells provide, so everyone is pushed toward the demons over time. Clamor accumulates as both sides fight more.
- **Later rule variants** (the "Ms. Pac-Man" levers): more demons, a demon that hunts Bloodied units across the whole map, a Hell that shrinks each round, team games with a shared Hell.

## 10. Pacing and balance

- **Rising sine wave:** quiet early Hell → a first demon scare (a wanderer or a mid-game push) → a breather while you rebuild → bigger late-game fights. Wanderer odds rise when nothing has happened, so long lulls are self-correcting.
- **Match length target:** 20–30 rounds, about 30–45 minutes hot-seat or online at a brisk pace. Async play is supported, so turns can be hours apart.
- **Turn length target:** Overworld 1–3 minutes, Hell 20–60 seconds. Hell is intentionally the *smaller* game: a punchy, tense coda to every turn.
- **Balance levers (all data-driven):** well yields, unit costs, demon sense radius and speed, catch count, Clamor amounts, wanderer odds, Rift Stone bonuses.
- **Difficulty for newcomers:** AI difficulty levels, and an optional "demon tutor" overlay that explains why a demon chose its target.

## 11. Problem catalog: what we're borrowing

Koster: "Steal them." The problems inside this game and where they come from:

| Problem | Borrowed from |
|---|---|
| Positioning relative to ranges in continuous space | Tabletop wargames (Warhammer-style measuring), skirmish games |
| Telegraphed enemy intent you can manipulate | Into the Breach |
| Push-your-luck harvesting | Push-your-luck board games (Can't Stop, Incan Gold) |
| Shared hostile neutral that both players steer | Lure mechanics in board games and the AI "aggro" of MMOs |
| Mobile production base | Nomadic factions in strategy games, mobile HQ units |
| Monarch-kill victory | Chess, classic fantasy RTS |
| Two linked economies | Value chains (Lost Garden), dual-board games |

## 12. Dressing and experience

- **Tone:** heroic fantasy above, oppressive horror below. The Overworld is bright and saturated, with clean ring UI. Hell is dark red and black with smoke, the demons are enormous silhouettes, and the UI sounds are low and heavy.
- **Consistency check:** dressing must not contradict systems. Demons must *look* like they are sensing (a sweeping eye or a heat-shimmer cone) so their attraction rules feel diegetic. Clamor looks like blood and embers seeping into the hex, which reads as "noise demons hear."
- **Stories players tell:** "I baited the demon onto their deep well with a single Offering and they never recovered." The game should generate those, rather than tell a scripted story. Light faction lore only.
- **Art plan:** start with geometric placeholders (circles, hexes, faction colours, simple icons). Upgrade to sprites later.

## 13. Motivations and pillars

**Audience:** strategy players who like readable, deterministic tactics (Into the Breach, chess-like games, classic RTS fans who'd like to play at a slower pace), and friends who play async over days.

**Pillars:**
1. **Read the map, not a meter.** All risk is visible in positions, rings, and intents.
2. **Two worlds, one economy.** Every decision above or below changes the other.
3. **Demons are a shared weapon.** Neither player controls them. Both can steer them.
4. **Asymmetric but legible.** Four factions that play differently, each explainable in one sentence.
5. **Short turns, long games.** Brisk hot-seat, comfortable async.

**Out of scope (for now):** real-time play, campaigns and story mode, unit veterancy, tech trees deeper than buildings that unlock units, and more than 4 players.

## 14. Open questions to playtest
- Should Hell be sequential (current design) or simultaneous orders resolved together? Sequential gives clearer feedback. Simultaneous gives more "read the human."
- Should demons act once per round or after each player's Hell phase? Once per round is fairer between players. After each phase gives tighter feedback.
- Is a 2-catch limit per demon too forgiving or too punishing?
- Does income only from Hell (plus the Sovereign and Rift Stones) create too much snowballing? A catch-up mechanic might be needed.
