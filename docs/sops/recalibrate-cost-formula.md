# SOP: Recalibrate the cost formula

Re-fit the formula from fresh sims, then check with generated factions that it prices features fairly. Afterwards, run [balance-unit-costs.md](balance-unit-costs.md).

**Takes:** about 1–2 hours of sims on 4 cores, and about 20 minutes of review.

## When

- A unit's stats or keywords change by more than a small tweak, or a unit is added or removed.
- A new keyword, attack type, armour type, terrain or combat rule is added, or the damage table, retaliation or the forest guard changes.
- A faction-wide trait is added or changed (pact, stride, rift claiming, Hell traits, a new chassis).
- At least once a milestone, even with no changes, to catch drift from rule changes elsewhere.

## Steps

1. **New features first.**
   - **A new keyword a fighter can have:** add it to `COMBAT_KEYWORDS` in `packages/sim/src/costs.ts`, and give it a rule in `randomUnit` (`packages/sim/src/chimera.ts`) saying which units may draw it.
   - **A new faction trait:** add it to the `traits` that `makeChimera` draws.
   - **A new stat:** add it to `features()` and `FORMULA_FEATURES`.
2. **Skirmishes** with a pool of generated fighters. The pool is what separates keywords from stats:
   ```
   scripts/costs.sh skirmish /tmp/costs 30 <seed>
   ```
   The pool size and seed must match in steps 2 and 3. Use a new seed each time.
3. **Fit and review:**

   ```
   scripts/costs.sh fit /tmp/costs 30 <seed>
   ```

   **Accept** when all of these hold:
   - the calibration k is between 0.8 and 2 (a clean mana-ratio curve);
   - the HP and attack exponents are positive;
   - no coefficient flipped sign since the last fit unless a rule changed to explain it;
   - the real units' formula prices correlate with their sim-fair prices, so most are within ±25%.

   Then write it: `scripts/costs.sh fit /tmp/costs 30 <seed> --write`. This updates `packages/sim/src/cost-formula.json`.

4. **Chimera validation.** Run at least 100 new random factions, each playing every real faction on both maps from both seats (1,600 games):
   ```
   scripts/costs.sh chimera /tmp/chimera 100 <seed>
   scripts/costs.sh chimera-fit /tmp/chimera
   ```
   The table gives each feature's effect on a Chimera's score (0.5 means even) and its z-score.
   - **Accept** when the mean score is 0.40–0.60 and no unit-level feature (`kw:*`, `ranged`, `heavy`) has |z| > 3.
   - **A unit feature with |z| > 3 is mispriced.** If the formula doesn't price it, add it to the formula. If it does, the fit is off, so collect more pool data and go back to step 2.
   - **A faction trait** (`forestGuard`, `pact`, `stride*`, Hell traits, `chassis:*`) **with |z| > 3 has a mana value:** effect ÷ the `startMana` effect = mana per game. Record it in `docs/costs.md`. That's the number to size a faction-wide price level by (see the balance SOP).
5. **Record.** Add a row to the history table in [../costs.md](../costs.md): the date, the units and skirmishes used, the coefficients, the Chimera mean, and any features flagged.
6. **Commit** the formula file and docs, with a CHANGELOG entry. Then run the balance SOP.
