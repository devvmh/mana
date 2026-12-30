# Mana costs from the sims

> **Halved on 2026-12-29.** Every Overworld price (units, buildings, the Hall, the Rite, the Pact, starting mana) was divided by two, while Hell's mana income stayed the same, so Hell pays twice as much in Overworld terms. Tables below that predate that are in the old, doubled prices; the formula's constant was lowered by ln 2 to match.

One formula for unit prices, grounded in combat sims, and a check of it using generated factions. Nothing here changes a price: it's a table to compare against the hand-set costs. To run it, see the SOPs: [balance unit costs](sops/balance-unit-costs.md) and [recalibrate the formula](sops/recalibrate-cost-formula.md). The current formula lives in `packages/sim/src/cost-formula.json`; `npm run -s sim -- --mode costs-price` prices every unit with it.

## Method

1. **Skirmishes** (`npm run sim -- --mode costs --shard k/4 --out sN.jsonl`, 1,644 fights).
   - Every fighting faction unit meets every other: 18 units, not counting Builders, Elders, Sovereigns or the Fishing Boat.
   - Each fight is an equal-mana squad against an equal-mana squad, at about 24 and about 40 mana a side, from both seats.
   - Three arenas: open ground, all forest, and a lake with land at both ends. Ships only fight in the lake.
   - Both sides use the same plain fighter AI, which converts, heals, strikes the best target and otherwise closes in. Ranged units keep at range.
   - A fight's score runs from +1 to −1: the mana-weighted health one side has left, minus the other side's.
2. **Calibration.** Six units also fight themselves with 1 to 2 times the mana on one side. The score follows `tanh(k · ln mana ratio)` with k ≈ 1.28. That turns any result into "fought as if it had x% more mana".
3. **Strength per mana.** Least squares over all the pairings, per arena, gives each unit a log strength per mana. The arenas are weighted 40% open, 30% forest, 30% lake.
4. **Sim-fair cost.** Current cost × strength, scaled so the whole roster's total stays the same.
5. **Formula.** A ridge fit of ln(sim-fair cost) on the unit's stats (`npm run sim -- --mode costs-fit --in s0.jsonl,…`):

```
cost ≈ 0.16 × HP^0.76 × Attack^0.41 × Move^0.09 × (1 + Range/100)^0.92 × (2.7 if air) × (0.9 if heavy)
```

## First fit, stats only (December 2026 roster)

| Unit             | Cost | Sim-fair | Formula |
| ---------------- | ---- | -------- | ------- |
| cin-pyromancer   | 12   | 19.5     | 8.0     |
| tide-leviathan   | 14   | 26.7     | 20.9    |
| cin-imp          | 5    | 9.0      | 7.5     |
| thorn-stormcrow  | 6    | 9.0      | 8.8     |
| sky-gryphon      | 11   | 13.1     | 11.8    |
| sky-longbow      | 7    | 6.7      | 7.6     |
| thorn-spitter    | 6    | 5.7      | 6.6     |
| tide-harpooner   | 6    | 5.3      | 7.2     |
| sky-spearman     | 5    | 3.8      | 3.8     |
| tide-reefguard   | 6    | 4.5      | 3.8     |
| cin-thrall       | 1    | 0.7      | 0.8     |
| tide-priest      | 7    | 4.7      | 4.8     |
| thorn-treewalker | 10   | 6.6      | 5.8     |
| sky-windcaller   | 7    | 4.5      | 7.2     |
| thorn-wolfkin    | 6    | 3.3      | 3.4     |
| cin-brute        | 10   | 4.8      | 5.7     |
| thorn-thresher   | 9    | 3.8      | 5.4     |
| tide-siren       | 12   | 4.6      | 4.1     |

**Faction price level** is the average ratio of current cost to formula cost:

| Faction   | Price level |
| --------- | ----------- |
| Skyhold   | 1.03        |
| Cinder    | 1.09        |
| Tidecourt | 1.30        |
| Thornwild | 1.25        |

Thornwild's units cost about 25% more than their fighting is worth. That fits its strengths sitting outside the fight: Elders call up units anywhere, it has no buildings to lose, it has the forest guard, and it has the Rite. Tidecourt pays about 30% more and also wins the least, so it has no such offset.

## What a skirmish can't see

- **Mobility and reach.** Speed barely shows in a fight (exponent 0.09). Wolfkin dashes, raids and scouting are worth more in a match.
- **Utility.** Healing (Priest), conversion (Siren) and carrying (Thresher) are undervalued.
- **Splash in tight squads.** Squads start packed, so the Pyromancer's splash finds many targets. Real armies spread out more, though the bots clump too.
- **Air against all comers.** Melee can't hit air, and half the roster is melee, so air units come out strong. In a match every faction has anti-air.
- **Ships.** A Leviathan in the lake is out of melee's reach. In a match it can't leave the water to reach a Sovereign.

So treat a sim-fair price far from the formula as a question, not an answer. Close agreement (Spearman, Thrall, Gryphon, Stormcrow, Wolfkin, Priest) is the strongest evidence.

## Food against mana

- **Solo Hell** (greedy bot, 30 turns, 100 games per setting):
  - +1 food a turn: 33.3 → 35.5 mana harvested, about 0.07 mana per food.
  - +2 food cap: no change.
- **Full matches** (normal bots, 64 games each): +1 food a turn for both players changed mana earned per round from 2.57 to 2.48 (±0.09), so no measurable effect.

With the current Hell bot, food isn't the bottleneck: it spawns about 8 units whatever the food, limited by free wells. So the exchange rate is near 0 mana per food today, and Granaries and Fishing Boats pay for themselves only if food ever runs short. A person playing may value food more, for example on Wardens to defend. The rate should be measured again if the Hell bot learns to use extra food.

### Food scarcity

The same match test with Delvers and Wardens costing 2× and 4× the Food, starting Food and caps scaled to match. Normal bots, 64 games per row:

| Food       | Mana a round | With +1 Food a turn | Rounds |
| ---------- | ------------ | ------------------- | ------ |
| As it was  | 2.56         | 2.48 (no effect)    | 36     |
| 2× scarcer | 2.43         | 2.63 (+0.20)        | 37     |
| 4× scarcer | 1.93         | 2.29 (+0.36)        | 34     |

Food only starts to matter once it's scarce. On 26 December 2026 food was halved: a flat cap of 3, and +0.5 Food a turn and +1 cap per gate, Granary and Fishing Boat; Forage gives +0.5.

## Second fit, with keywords (26 December 2026)

There were 4,644 skirmishes: the 1,644 above, plus 30 generated fighters each meeting every real unit. Generated units vary their stats and keywords independently, which separates the two:

```
ln cost = −2.56 + 0.71 ln HP + 0.52 ln Attack + 0.12 ln Move + 1.18 ln(1 + Range/100) + 1.21 air + 0.21 heavy + keywords
```

| Keyword | Price × | Keyword    | Price × |
| ------- | ------- | ---------- | ------- |
| Burn    | 1.63    | Swarm      | 1.17    |
| Ambush  | 1.52    | Camouflage | 1.11    |
| Splash  | 1.48    | Stiff      | 1.05    |
| Dash    | 1.36    | Escape     | 1.04    |
| Heal    | 1.28    | Persist    | 1.01    |
| Convert | 1.28    | Flammable  | 0.89    |
| Fortify | 1.23    |            |         |

Faction price level against this formula: Skyhold 1.17, Cinder 1.03, Tidecourt 1.30, Thornwild 1.56.

## Chimera check (26 December 2026, before the food halving)

There were 100 generated factions. Each took a random real chassis (buildings, economy, helpers), random fighters priced by the second fit, and random faction traits. Each played every real faction on both maps from both seats with the normal bots: 1,600 games. The table is a linear model of each Chimera's score, where 0.5 is even and a draw counts half:

- **Mean score 0.655.** The formula prices fighters about 15–30% below the hand-set level, so Chimeras field more army for the same mana. The formula needs an overall scale calibrated in matches, not only in skirmishes. This fails the SOP's acceptance (0.40–0.60).
- **Delvers move 2 in Hell** (Skyhold's Hell trait): +0.18 score, z = 5. It's free and shouldn't be.
- **Thornwild's chassis** (Elders, no buildings, the wandering gate, the Rite): +0.21 against Skyhold's chassis, z = 3.9. That matches Thornwild topping every table.
- **Ranged fighters:** +0.20 per share of the army, z = 2.4. Matches reward range more than skirmishes do.
- **No measurable effect:** the forest guard, the pact, Hellsworn, the offering, cleansing, stride, rift claiming, and every keyword (|z| ≤ 2).

## Match calibration (26 December 2026, halved food, Thornwild fix, old fire rules)

Chimeras priced by the skirmish formula averaged 0.738 under the current rules. Paired runs (48 identical Chimeras each, only the prices differing; 768 games per run) tuned it:

| Formula                                                         | Chimera mean        |
| --------------------------------------------------------------- | ------------------- |
| Skirmish fit                                                    | 0.738               |
| ×1.28 overall                                                   | 0.659               |
| ×1.28, range 1.18 → 1.40                                        | 0.616               |
| ×1.92, range 1.40, Burn 0.10, Splash 0.15, Stiff 0.30, Escape 0 | **0.495** (adopted) |
| ×2.23, same                                                     | 0.464               |

Each +1 on the log price of a Chimera's fighters moves its score by about −0.32.

**Formula and Chimera scale are kept apart.** The adopted Chimera prices are about 1.7× what the same formula, anchored to the real units' average price, gives. Random stat and keyword mixes are worth less than designed units. Unit prices are also only part of a match, with the economy, chassis and starting force unchanged. So `cost-formula.json` stores the formula's shape, anchored so the real units average their current prices, and a separate `chimeraScale` (1.715) that only the generator uses.

What's still flagged after calibration (|z| ≥ 2):

- **Burn**, z = −3.4. Burn fighters still do worse even with Burn priced at almost nothing, which points at how the bots use fire, not at the price. It was measured before fire became unruly and started burning friends, so it needs measuring again.
- **`chassis:cinder`** (+0.29) and **`startMana`** (z = 5.6) come from the generator. Cinder's 6 starting Thrall slots become 6 random fighters, so that chassis starts with far more army. Next fix: scale the starting army to the chassis's original mana.
- **Delvers that move 2** (+0.13) and **cleansing** (+0.11) are Hell traits worth pricing.

## Lock-in before the navy (29 December 2026)

Recorded after the price halving and the map changes (open Dry Highlands, thicker Deepwood, Lake Heart's home ponds), before embarked units replace boats.

**Win rates** (normal bots, every pairing, both seats, 4 games each; win %):

| Map            | Skyhold | Cinder | Tidecourt | Thornwild | Draws |
| -------------- | ------- | ------ | --------- | --------- | ----- |
| River Crossing | 38      | 72     | 31        | 53        | 2/64  |
| River Delta    | 34      | 34     | 53        | 53        | 8/64  |
| Dry Highlands  | 41      | 56     | 31        | 63        | 3/64  |
| Lake Heart     | 59      | 22     | 50        | 44        | 8/64  |
| Deepwood       | 31      | 44     | 41        | 75        | 3/64  |
| Twin Isles     | 69      | 13     | 59        | 50        | 3/64  |
| **Average**    | **45**  | **40** | **44**    | **56**    |       |

**Chimera scale.** Chimeras are now composed from two chassis (with or without buildings) and start with the same value as the real factions, so the old scale (1.715, set when random starts made them stronger) left them far too weak: mean 0.07. The same 100 Chimeras (1,600 games each run) scored 0.455 at a scale of 1.1 and 0.305 at 1.25, and earlier runs gave 0.59 at 1.0. `chimeraScale` is now **1.05**.

At 1.1 no feature reached |z| = 3, which passes the recalibration SOP. Closest: Fortify (−0.32, z −2.7), Escape (+0.33, z 2.7), ranged share (−0.25, z −2.5), and having buildings (+0.13, z 2.1).

## After the navy (29 December 2026)

Recorded with embarking in (PR #124) and equal starts (Tidecourt's pond, Thornwild's wood). Win %, 4 games per pairing per seat, normal bots; equal starts without the navy in brackets:

| Map            | Skyhold | Cinder  | Tidecourt | Thornwild | Draws (of 64) |
| -------------- | ------- | ------- | --------- | --------- | ------------- |
| River Crossing | 28 (28) | 44 (47) | 41 (34)   | 63 (72)   | 8 (6)         |
| River Delta    | 47 (38) | 50 (25) | 47 (66)   | 50 (50)   | 2 (7)         |
| Dry Highlands  | 44 (50) | 59 (59) | 34 (34)   | 63 (56)   | 0 (0)         |
| Lake Heart     | 69 (63) | 13 (22) | 63 (34)   | 47 (53)   | 3 (9)         |
| Deepwood       | 50 (47) | 34 (31) | 25 (28)   | 81 (81)   | 3 (4)         |
| Twin Isles     | 34 (56) | 31 (13) | 34 (38)   | 50 (28)   | 16 (21)       |
| **Average**    | 45 (47) | 39 (33) | 41 (39)   | 59 (57)   |               |

**Chimeras** (99 of 100 generated factions, seed `navy`, every real faction on both seats, scale 1.05): mean score **0.605**, up from about 0.48 before the navy, so Chimeras gained more from embarking than the real factions did (they had only a Raft before). Two features now pass |z| > 3: **ranged −0.49 (z −3.9)** and **ambush −0.44 (z −3.3)**: at their formula prices they're worth less than melee now that melee can sail to the fight. Next closest: beach stride +0.13 (z 2.4), stiff −0.27 (−2.1), Delvers that move 2 +0.12 (2.1), forest stride +0.12 (2.0). No price changes yet.

**Formula update after the navy.** Ranged −0.286 (a premium on top of the range curve, now a discount), ambush −0.254 and stiff −0.150 in log price (each score effect turned into mana at the run's own +0.065 score per mana, as a share of a 30-mana army), re-anchored so the real units keep their average level; `chimeraScale` back to **1**; and a new `traits` table in `cost-formula.json` pricing faction traits for the generator: beach stride, forest stride and Delvers that move 2, **2 mana each** (a Chimera that draws one starts with that much less). Real factions' starts stay equal (36): traits are to be balanced by buffs and nerfs within the faction, not by smaller starts.

The same 99 Chimeras again: mean **0.579**, and nothing flagged at |z| > 3:

| Feature                  | Before | After  |
| ------------------------ | ------ | ------ |
| Ranged                   | −0.485 | −0.048 |
| Ambush                   | −0.437 | −0.241 |
| Stiff                    | −0.272 | −0.183 |
| Beach stride             | +0.130 | +0.098 |
| Forest stride            | +0.122 | +0.068 |
| Delvers that move 2      | +0.122 | +0.054 |
| (largest now) Camouflage | −0.258 | −0.328 |

Starting mana's effect came out at −0.017 this time, so the conversion rate is shaky: ambush and the traits moved about halfway. No real price changes yet.

## Every trait in the formula (29 December 2026)

The formula now has a term for every trait a fighter can have, not only stats and combat keywords: **attack type** (magic, siege, anti-air; melee and ranged were already in), **water only** (ships, sea beasts), **amphibious**, and a unit's own multipliers (**vsAir** over its attack type's, **vsNaval**, ln **vsBuildings**). The Chimeras now draw all of them: a surface fighter is a ship 15% of the time and a swimmer 15% (ships launch from the Chimera's Bridge, or an Elder by the shore, and aren't in the starting army), and multipliers turn up now and then. Embarking from any shore is a drawn trait too. Carrying is gone from the game (no unit used it).

Each Chimera's prices are also nudged together, up or down by up to 35% (`priceLevel`, the mean ln of price over formula). That measures directly what a price change is worth: **1.136 score per ln of price** (z −17.7), which replaces the starting-mana estimate the earlier conversions leaned on. Faction traits are turned into mana at 1.136 / 30 = **0.038 score per mana** (a 30-mana starting army).

159 Chimeras (seed `terms`), mean 0.454. Effects with |z| ≥ 2: Dash −0.47 (z −4.2), water only −0.41 (−3.7), vsAir +0.23 (+3.0), embarking anywhere −0.12 (−2.9), Ambush −0.22 (−2.5).

**Formula update.** Each effect turned into log price (effect / 1.136) and shrunk by z²/(z²+1), so weak readings move little; then re-anchored so the real units cost what they do now on average. A pure upside can't make a unit cheaper: Dash, Ambush and Camouflage go to 0 (they measured negative, which says the bots underuse them, not that they hurt), and vsNaval and vsBuildings stay 0. Biggest changes: water only **−0.335**, vsAir **+0.179** per point over the attack type's, magic **+0.099**, burn 0.10 → 0.24, swarm 0.16 → 0.03, amphibious +0.064. Faction traits in the generator: beach and forest stride 1 mana each (down from 2), Delvers that move 2: 3 (up from 2), a Chimera with buildings 1 mana cheaper, the rest 0 (embarking anywhere measured −3 but is a pure upside).

Real units by formula, before → now (prices unchanged): Leviathan 20.2 → **15.4** (price 9), Gryphon 11.2 → 9.9 (6), Pyromancer 6.3 → 7.7 (8), Siren 2.5 → 2.8 (4), Thresher 3.0 → 2.1 (4), Wolfkin 1.9 → 1.4 (2). The Leviathan is still the furthest under its formula; how much a ship is worth depends heavily on the map's water, which the formula can only average.

## Price changes after the formula update (29 December 2026)

Leviathan 9 → **10**, Gryphon 6 → **8**, Siren 4 → **3**, Thresher 4 → **2** (Pyromancer stays 8, Wolfkin 2). Starts kept at 36: Skyhold drops a Longbow and starts with 4 mana (was 1); Tidecourt starts with 4 mana (was 3).

Win %, 4 games per pairing per seat, normal bots; the pass before these changes (after the navy) in brackets:

| Map            | Skyhold | Cinder  | Tidecourt | Thornwild | Draws (of 64) |
| -------------- | ------- | ------- | --------- | --------- | ------------- |
| River Crossing | 50 (28) | 28 (44) | 53 (41)   | 56 (63)   | 4 (8)         |
| River Delta    | 28 (47) | 41 (50) | 72 (47)   | 56 (50)   | 1 (2)         |
| Dry Highlands  | 31 (44) | 59 (59) | 38 (34)   | 69 (63)   | 1 (0)         |
| Lake Heart     | 66 (69) | 13 (13) | 72 (63)   | 34 (47)   | 5 (3)         |
| Deepwood       | 41 (50) | 34 (34) | 44 (25)   | 78 (81)   | 1 (3)         |
| Twin Isles     | 38 (34) | 25 (31) | 59 (34)   | 56 (50)   | 7 (16)        |
| **Average**    | 42 (45) | 33 (39) | 56 (41)   | 58 (59)   |               |

## Cinder embarks for free (29 December 2026)

Same pass as above with Cinder's `embarkCost` at 0. Five maps came out game-for-game identical (the bots never embark there: they walk round or cross bridges); only Twin Isles changed: Skyhold 38, **Cinder 38 (was 25)**, Tidecourt 50 (59), Thornwild 53 (56), 7 draws. Averages: Skyhold 42, Cinder **36** (33), Tidecourt 55 (56), Thornwild 58 (58). Cinder's Lake Heart weakness (13) isn't about the water crossing.

## Cheaper Imps and Pyromancers (29 December 2026)

Embarking back to 1 mana for everyone; Imp 4 → **3**, Pyromancer 8 → **7**; Cinder starts with a second Brute and 8 Thralls (was 6), still 36. Win %, 4 games per pairing per seat:

| Map            | Skyhold | Cinder | Tidecourt | Thornwild | Draws (of 64) |
| -------------- | ------- | ------ | --------- | --------- | ------------- |
| River Crossing | 34      | 75     | 31        | 50        | 3             |
| River Delta    | 19      | 63     | 63        | 44        | 4             |
| Dry Highlands  | 19      | 72     | 38        | 66        | 2             |
| Lake Heart     | 66      | 19     | 72        | 31        | 4             |
| Deepwood       | 38      | 47     | 34        | 75        | 2             |
| Twin Isles     | 34      | 34     | 59        | 53        | 6             |
| **Average**    | 35      | 52     | 50        | 53        |               |

Cinder goes from 33 to 52, mostly at Skyhold's expense (42 → 35). Lake Heart is still Cinder's worst map. Then Thralls embark free (`embarkCost` 0 on the unit; it still ends the move).

With free Thralls, the same pass is game-for-game identical except on Twin Isles (Tidecourt 56, was 59; 7 draws, was 6): the bots hardly ever embark Thralls.

**Draws.** Every win % in this file so far counts a draw as a loss for both sides, so a map's four numbers add up to less than 200. From now on the sim's table shows **score %** (a draw is half a win; they add up to 200). The free-Thrall pass scored that way:

| Map            | Skyhold | Cinder | Tidecourt | Thornwild |
| -------------- | ------- | ------ | --------- | --------- |
| River Crossing | 34      | 78     | 38        | 50        |
| River Delta    | 22      | 67     | 62        | 48        |
| Dry Highlands  | 22      | 75     | 38        | 66        |
| Lake Heart     | 66      | 27     | 75        | 33        |
| Deepwood       | 38      | 50     | 36        | 77        |
| Twin Isles     | 42      | 41     | 64        | 53        |
| **Average**    | 37      | 56     | 52        | 55        |

## Longbow 260, Pyromancer 200, Builders kept alive (29 December 2026)

Score % (a draw is half a win), 4 games per pairing per seat; the free-Thrall pass in brackets:

| Map            | Skyhold | Cinder  | Tidecourt | Thornwild | Draws (of 64) |
| -------------- | ------- | ------- | --------- | --------- | ------------- |
| River Crossing | 52 (34) | 53 (78) | 42 (38)   | 53 (50)   | 5 (3)         |
| River Delta    | 48 (22) | 44 (67) | 56 (62)   | 52 (48)   | 7 (4)         |
| Dry Highlands  | 45 (22) | 47 (75) | 41 (38)   | 67 (66)   | 2 (2)         |
| Lake Heart     | 61 (66) | 19 (27) | 80 (75)   | 41 (33)   | 7 (4)         |
| Deepwood       | 56 (38) | 23 (50) | 39 (36)   | 81 (77)   | 3 (2)         |
| Twin Isles     | 44 (42) | 38 (41) | 67 (64)   | 52 (53)   | 12 (7)        |
| **Average**    | 51 (37) | 37 (56) | 54 (52)   | 58 (55)   |               |

## Bots chase only what they can hit (30 December 2026)

Two bot fixes, no price changes. A unit defending its Sovereign now goes only after enemies it can hurt and reach: before, Cinder's Thralls on Lake Heart walked to the shore beside a Tide-Priest or Leviathan out on the water and stood there to be shelled, and the bot kept buying Thralls to replace them (50 by round 60 in one game). And a bot cut off from the enemy now saves for the best unit that can get there, not the best unit overall (which may be stuck at home too).

Score %, 4 games per pairing per seat; the pass above in brackets:

| Map            | Skyhold | Cinder  | Tidecourt | Thornwild | Draws (of 64) |
| -------------- | ------- | ------- | --------- | --------- | ------------- |
| River Crossing | 55 (52) | 53 (53) | 42 (42)   | 50 (53)   | 6 (5)         |
| River Delta    | 41 (48) | 44 (44) | 61 (56)   | 55 (52)   | 4 (7)         |
| Dry Highlands  | 47 (45) | 50 (47) | 34 (41)   | 69 (67)   | 0 (2)         |
| Lake Heart     | 61 (61) | 28 (19) | 72 (80)   | 39 (41)   | 11 (7)        |
| Deepwood       | 42 (56) | 17 (23) | 56 (39)   | 84 (81)   | 3 (3)         |
| Twin Isles     | 41 (44) | 41 (38) | 69 (67)   | 50 (52)   | 7 (12)        |
| **Average**    | 48 (51) | 39 (37) | 56 (54)   | 58 (58)   | 31 (36)       |

Within the noise of 4 games a pairing, except Cinder on Lake Heart. The draws left on Lake Heart are mostly Cinder against Tidecourt: Tidecourt's Sovereign stays in its home pond, which only fliers, ships and ranged units near the shore can reach, and Tidecourt buys mostly Leviathans, which can't leave the lake. On Twin Isles the draws come from armies crossing a few boats at a time, 200 a turn.

## Is splash underpriced? (30 December 2026)

The last Chimera check flagged **splash +0.56 (z 3.9)** and **water only −0.31 (z −2.9)**. Taken at face value they would put the Pyromancer's formula price at 9.3 (now 5.9, price 7) and the Leviathan's at 18.8 (now 15.4, price 10).

A direct test: the same six-map pass with splash taken off the Pyromancer and the Leviathan.

| Map            | Cinder, splash → none | Tidecourt, splash → none |
| -------------- | --------------------- | ------------------------ |
| River Crossing | 53 → 44               | 42 → 42                  |
| River Delta    | 44 → 44               | 61 → 63                  |
| Dry Highlands  | 50 → 50               | 34 → 38                  |
| Lake Heart     | 28 → 20               | 72 → 73                  |
| Deepwood       | 17 → 20               | 56 → 50                  |
| Twin Isles     | 41 → 44               | 69 → 64                  |
| **Average**    | 39 → 37               | 56 → 55                  |

Without splash, Cinder loses 2 points and Tidecourt 1: about half a mana of starting army, where the Chimera reading says over 3 mana per Pyromancer. So the real units' splash isn't underpriced, and the Chimera term is likely picking up something else (Chimera splash lands on any attack type, melee included). No price change. The water-only reading points the other way from the formula's Leviathan price (15.4 against a real 10 that holds its own), so it agrees with the games; a formula-only update could take it in.

Also tried and dropped: bots crossing the water in groups of three. On Twin Isles it raised draws from 7 to 13 and cost Cinder 5 points: the groups wait on the shore while their mates are picked off.

## Exceptions

Units and factions priced outside the formula on purpose. See the balance SOP.

| What                      | Price vs formula          | Why                                                                                                              |
| ------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Thornwild (whole faction) | about +25–55%             | Elders, no buildings, the wandering gate and the Rite (the Chimera chassis effect)                               |
| Wolfkin                   | about 2× its combat price | Speed, Dash and raids count in matches, not in a straight fight (and 7 mana brought Thornwild back to about 50%) |

## History

| Date       | Fit                | Units             | Skirmishes | Chimera mean         | Flagged                                                       |
| ---------- | ------------------ | ----------------- | ---------- | -------------------- | ------------------------------------------------------------- |
| 2026-12-26 | stats only         | 18                | 1,644      | not run              | none                                                          |
| 2026-12-26 | stats and keywords | 18 + 30 generated | 4,644      | 0.655 (100 Chimeras) | overall scale; Delvers that move 2; Thornwild chassis; ranged |
| 2026-12-29 | scale only (1.05)  | composed Chimeras | none       | 0.455 at 1.1 (100)   | none at abs(z) > 3                                            |
