# Thornwild (chaotic, wilderness)

The wild itself, gone to war. It has **no buildings**, so there's no base to raid, but losing an Elder hurts badly.

- **Mobile trainers:** the Elder Mother (the Sovereign) calls up Elders, Treewalkers and Stormcrows; Elders call up Wolfkin, Spitters, Treewalkers and Threshers. Both call beside themselves, anywhere on the map. It costs the trainer its action and the unit's listed cost.
- **Economy:** like everyone, all mana comes from Hell. A unit standing on a rift site at the start of your turn, with no enemy there, **claims** it (`claimsRifts`); the claim lasts until an enemy ground unit ends a turn on it. Claims pay nothing, but the Rite needs one. An Elder in a forest can **Forage** for +1 Hell Food.
- **The Rite:** the Elder Mother, standing on a claimed rift site, pays 10 mana to raise a second Gate-Shade in Hell. Enemy ground units that end a turn on the Rite break it.
- **Start:** no hall. A full game starts with the Elder Mother, an Elder, the skirmish army (4 Spitters, 2 Treewalkers hidden at random spots in the woods on its side, within 600 of its start, 2 Wolfkin) and 1 mana. Having no buildings counts as a Hall (3) in the 36-mana starting budget.
- **Treewalker camouflage** (`camouflage` keyword): in a forest, only enemies within 80 can attack it, and its attacks draw no retaliation.
- **Signature units:** Wolfkin (fast, Dash and Persist), Thornspitters (ranged), Treewalkers (heavy, Fortify), Stormcrows (air scouts, Escape), Threshers (river sharks: ×1.5 against anything on the water, `vsNaval`). Its land units embark from any shore (`embark: "anywhere"`), not just a bridge. Hide waits for fog of war.
- **Hell trait — Wandering Gate:** its gates are Gate-Shades that move 1 hex a turn, following the good wells. Demons can still overrun one; it re-forms at home 2 rounds later (`hell.wanderingGate`).

Everything about the faction is in [`faction.json`](faction.json).
