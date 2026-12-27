# Mana costs from the sims

A first pass at one formula for unit prices, grounded in combat sims. Nothing here changes a price: it's a table to compare against the hand-set costs.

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

## Results (December 2026 roster)

| Unit             | Cost | Sim-fair | Formula |
| ---------------- | ---- | -------- | ------- |
| cin-pyromancer   | 8    | 19.5     | 8.0     |
| tide-leviathan   | 14   | 26.7     | 20.9    |
| cin-imp          | 5    | 9.0      | 7.5     |
| thorn-stormcrow  | 6    | 9.0      | 8.8     |
| sky-griffon      | 11   | 13.1     | 11.8    |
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

So treat a sim-fair price far from the formula as a question, not an answer. Close agreement (Spearman, Thrall, Griffon, Stormcrow, Wolfkin, Priest) is the strongest evidence.

## Food against mana

- **Solo Hell** (greedy bot, 30 turns, 100 games per setting):
  - +1 food a turn: 33.3 → 35.5 mana harvested, about 0.07 mana per food.
  - +2 food cap: no change.
- **Full matches** (normal bots, 64 games each): +1 food a turn for both players changed mana earned per round from 2.57 to 2.48 (±0.09), so no measurable effect.

With the current Hell bot, food isn't the bottleneck: it spawns about 8 units whatever the food, limited by free wells. So the exchange rate is near 0 mana per food today, and Granaries and Fishing Boats pay for themselves only if food ever runs short. A person playing may value food more, for example on Wardens to defend. The rate should be measured again if the Hell bot learns to use extra food.
