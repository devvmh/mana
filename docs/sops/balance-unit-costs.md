# SOP: Balance unit costs

Bring unit prices in line with the cost formula. Run this before a release, after a balance complaint, or after the formula is recalibrated ([recalibrate-cost-formula.md](recalibrate-cost-formula.md)).

**Owner:** whoever runs it. **Approver:** Devin. Prices only change with his OK: no unrequested nerfs.
**Takes:** about 10 minutes to price, plus about 30 minutes of sims to validate.

## Rules

- **Most units conform.** A unit's cost should be within ±15% of its formula price, rounded to whole mana.
- **Exceptions are named.** A unit may sit outside the band only for something the formula can't see: utility (healing, conversion, carrying, food), mobility that matters strategically, or a role tied to terrain such as ships. Every exception goes in the exceptions table in [../costs.md](../costs.md), with its reason.
- **A faction-wide price level is rare.** A whole faction may be priced above or below the formula by a constant factor. It needs a named, offsetting faction trait (for example, Thornwild's units cost about 25% over the formula, offset by Elders, no buildings, the forest guard and the Rite). It's recorded in the same table. Size the factor from the trait's mana value in the latest Chimera run (step 4 of the recalibration SOP).
- **Buildings and food aren't in the unit formula.** Price them from their economic return in match sims (see "Food against mana" in [../costs.md](../costs.md)).

## Steps

1. **Branch** on top of the current stack.
2. **Price table.** It needs no sims:
   ```
   npm run -s sim -- --mode costs-price
   ```
   It lists every fighting unit's current cost, formula price and how far off it is.
3. **Shortlist.** Mark every unit outside ±15% that isn't already a recorded exception. For each one, decide between:
   - **reprice** to the rounded formula price;
   - **record an exception**, with its reason;
   - **change its stats** instead, if the price is right for its role.
4. **Ask Devin.** Show the shortlist: unit, current cost, formula price, proposed change and why. Change nothing without approval.
5. **Apply** the approved changes to `packages/engine/src/factions/<faction>/faction.json`. Then run:
   ```
   npm run -s -w @mana/engine faction-schema && npx prettier --write packages docs
   ```
6. **Starting forces.** Recount each faction's starting force at the new prices: the Hall counts as 10, and the target is 20–30 mana (Tidecourt 33 for now). Update `docs/game-design.md` if a total changed.
7. **Validate in matches.** Run the matchups on both maps, before and after the change:
   ```
   npm run -s sim -- --mode match --matchups --games 6 --bots normal,normal --map river-crossing
   npm run -s sim -- --mode match --matchups --games 6 --bots normal,normal --map river-delta
   ```
   **Accept** when every faction's combined win rate is 40–60%, and no faction moved more than 10 points the wrong way. Otherwise go back to step 3.
8. **Check:** `npm run -s lint && npm run -s typecheck && npx vitest run`, plus `npm run -s build && npx playwright test` if any client text changed.
9. **Ship.** Add a CHANGELOG entry listing the price changes, add the exceptions to `docs/costs.md`, then open the PR, add it to the stack and update the dev server.
