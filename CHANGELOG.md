# Changelog

## Unreleased (M8: AI opponent)

- **Art:** the Salamander is painted, and the lava crust is textured in three cooling stages (glowing, dull red, sinking). The Salamander's full animation sheet (idle, move, attack, hit, death) is in `art/sheets/`, ready for when the game plays frame animations.
- **Salamander** (Cinder, 3 mana, from the Forge): an amphibious fire-lizard, 15 HP, attack 6, heavy, that walks and swims at the same speed. **Lava crust:** open water it crosses hardens behind it into a deck anyone can walk (ships can't pass) that sinks after 3 of its owner's turns or when broken (3 HP), drowning whoever stands on it and can't swim. **Lava-steam:** ×1.5 against anything on the water. Cost formula: new `crust` term (0.18, an estimate until fitted); formula price 2.7. Art spec in `docs/art/salamander.md`. Fix: a bridge going down no longer drowns boats elsewhere on the water.
- **Fix:** Thralls trained to a picked spot both stand there; the second one used to appear beside the Forge.
- **Desktop controls:** left-click selects, right-click moves, marches or strikes (and backs out of placing a building or picking a spot); a left-drag draws a selection box, a right-drag or the arrow keys pan the Overworld. Touch is unchanged: tap to select, tap to act, press and hold then drag for a box.
- **Group moves.** Select several units: drag a box round them (right-drag or the arrow keys now pan the Overworld), Shift+click to add or drop one, or on touch press and hold then drag (or turn on **Select several** and tap them) and tap ground to send them together: each gets its own spot round the flag in the group's shape, previewed as you hover, and they keep together (nobody more than 100 ahead of the one furthest behind). Tap an enemy and everyone who can reach it strikes. Cinder's Thralls now start in front of its Brutes, in two ranks of four. New command `groupOrder`. Standing orders now cross water: a land unit walks to where it can embark, sails, lands and walks on. Orders walk nearest-the-flag first, in passes until nobody gets further, stop beside the route when a friend is on it, and move to the nearest free spot when a friend has settled on the flag.
- **The Leviathan crawls ashore.** It is amphibious now: move 120, double in water like the rest of Tidecourt (240), and a quarter on land (30), through a new unit field `landSpeed`. It counts as a ship (for anti-ship damage) only while in the water. Ships with a water stride now really move double in water too, as the reach outline already showed (moves had charged them full cost). The cost formula counts a unit with land speed s as 1 − s water only and s amphibious (Leviathan 15.9, was 15.4; price unchanged at 10).
- Bots buy for the enemies they can actually reach (no more Thralls bought against Leviathans on the lake), back out of reach of enemies they can't hit back while they gather, and send ships with no way to their goal (a Sovereign in a landlocked pond) to the nearest water they can get to. Bot moves skip spots too tight to stand in. Draws 25 in 384 games (was 31; Lake Heart 5, was 11); Skyhold 50, Cinder 36, Tidecourt 56, Thornwild 59.
- Bots defend only against enemies they can hurt and reach (no more Thralls parked on the shore under a Leviathan's guns), and a bot cut off from the enemy saves for the best unit that can get there. Balance unchanged within the noise; 31 draws in 384 games (was 36).
- **Lighter drawing.** The menu no longer starts the board renderer (it checks the server at once instead). The board draws at full rate only while something moves or the player is using it, at 30 frames a second while it only idles, and twice a second when nothing idles (Reduce motion). Without a GPU (software WebGL, as on CI) idle sway and antialiasing are off: each frame there costs ~100 ms of CPU. The online browser tests run 3–10× faster and no longer time out.
- Range: Longbow 260 (was 240), Pyromancer 200 (was 260; its shots splash). Bots don't rebuy a Builder while enemies are at their Hall, and a threatened Builder falls back to whichever of its Hall or Sovereign is farther from the danger.
- Thralls embark free (others pay 1 mana); embarking still ends the move. New unit field `embarkCost`.
- Imp 3 (was 4), Pyromancer 7 (was 8). Cinder starts with a second Brute and 8 Thralls (was 6); still worth 36.
- Prices: Leviathan 10 (was 9), Gryphon 8 (was 6), Siren 3 (was 4), Thresher 2 (was 4). Skyhold starts with one Longbow fewer and 4 mana; Tidecourt starts with 4 mana. Every start is still worth 36.
- The cost formula prices every trait: attack type, water only, amphibious, and units' own multipliers against fliers, ships and buildings. Chimeras now include ships and swimmers, with prices nudged to measure what a mana is worth. No real prices changed.
- Carrying is gone: the `carry` and `deck` keywords, `capacity`, and the Board and Unload commands. No unit used them since land units embark instead.
- **The navy: any land unit can embark.** For 1 mana, a land unit takes to the water in its faction's boat, standing on one of its own bridges, the boat setting off beside it (Thornwild: from any shore). Afloat it sails at 200 behind a heavy hull, keeps its weapon and range, and leaves Fortify, Camouflage and calling-up on land; it lands on any shore (ending its move; it can still attack). Galleys and Rafts are gone (bridges no longer launch boats), and the Thresher carries no one now (new saddle-less art) but hits anything on the water at ×1.5. New boat art for embarked units. The bots embark when walking is the long way round, keep mana for it, build a pier when cut off, and land near their goal. Chimeras embark too (no more Raft).
- **Cost formula after the navy:** ranged, Ambush and Stiff priced lower, faction traits (beach and forest stride, Delvers that move 2) worth 2 mana each to the Chimera generator, and the Chimera scale back to 1. No real prices changed.
- **Every side starts the same distance from the enemy.** Tidecourt no longer moves its start to the nearest lake, nor Thornwild to the nearest forest: each brings its home to its map start instead, a pond (Tidecourt) or a wood (Thornwild). Thornwild's Treewalkers start hidden at a random wooded spot on its side (mirrored for either seat), not always the most forward one. Lake Heart's home ponds are gone (Tidecourt brings its own). Terrain now layers in list order in the engine, as it's drawn, so a pond can sit on an island and a wood in a clearing.
- **Balance lock-in before the navy.** Win rates on all six maps and the Chimera check recorded in docs/costs.md; the Chimera price scale is now 1.05 (was 1.715), which puts generated factions near even (0.455 at 1.1).
- **Fire looks like fire, and stays off the water.** Pyromancer fires use new animated flames, are three quarters the size (radius 34–56, was 45–75), and only burn dry land: not water, the sand along a shore or bridge decks. A strike on a unit there still hurts; the ground just won't catch, and the flames are drawn only where it can. Bridges no longer burn (one Pyromancer strike destroys a bridge anyway). Each fire shows how many of its owner's turns it has left. Land units can also walk right down to the waterline, their edge a little in the water.
- **Online fixes.** An online skirmish stays a skirmish when the joiner picks a different faction (it was rebuilt as a full game, with Hell). Before anyone joins, the open seat's faction, army and mana are hidden, so the joiner's pick isn't given away. Invite links survive being retyped: new game ids and invites are lowercase letters and digits with no look-alikes, invites ignore case and punctuation, and game ids ignore case. Peeking at Hell during the opponent's turn shows your own mana, income, food and units, not theirs.
- **Lake Heart: a home pond behind each base.** Tidecourt settles round the nearest lake on its half, which was the great lake in the middle, so its Sovereign and Temple sat on the front line in Spitter range from the shore. Now it lives in its pond at the back. Tidecourt on Lake Heart: 38 → 50% (Thornwild 0–8 → 5–2, Skyhold 5–3 → 7–0).
- **Boarding is easier.** Tap your carrier (a Thresher, Galley or Raft) with a unit selected and the unit walks over and climbs aboard, if it can get there this turn; or select the carrier and tap a unit to load it. A carrier that can't take the unit says why instead of quietly selecting itself.
- **Dry Highlands is open ground; Deepwood is thicker.** Dry Highlands loses its central forest ridges (only two small copses far out on the top and bottom edges) and its bases sit further apart, so a rush has a long walk; Deepwood's rift clearing and side glades are smaller, so fights spill into the trees. Thornwild now wins more in Deepwood (66 → 75%) than in Dry Highlands (78 → 63%).
- **Every Overworld price is halved; Hell pays the same.** Units, buildings, the Hall rebuild (3), the Rite (10), the Pact of Embers (15) and starting mana are all divided by two, so mana from Hell buys twice as much. Thralls are now 2 for 1 mana (prices go in halves; a pair is a whole mana). Full games start worth 36, skirmish armies 25–30. The cost formula and Chimeras are halved to match.
- **A premium on ranged units:** Longbow 10, Wind-Caller 6, Harpooner 8, Priest 6, Siren 8, Leviathan 18, Spitter 8. The Pyromancer stays 16 (its premium is offset by its friendly fire). Skirmish armies, still 50–60: Skyhold a Gryphon, 3 Longbows, 3 Spearmen; Tidecourt 3 Harpooners, 3 Reefguard, a Priest, a Siren; Thornwild 4 Spitters, 2 Treewalkers, 2 Wolfkin. Starting mana keeps every full game at 72.
- **Walking through fire burns.** A ground unit whose path crosses a fire takes its damage, friend or foe, as one ending its turn there does. Fire hurts a unit at most once a turn.
- **Chimera starts are even.** Since full games start with an army, a Chimera got its chassis's army free at random formula prices, worth anywhere from 18 to 300 mana. It now gets the same starting value as the real faction, in units that fit the budget plus mana. The cost formula also has a `ranged` feature (no weight yet).
- **Repricing, and every price is even.** Units: Gryphon 12, Imp 8, Stormcrow 8, Pyromancer 16, Longbow 8, Spearman 6, Brute 6, Siren 6, Wolfkin 4, Wind-Caller 4, Priest 4, Treewalker 8, Thresher 8, Galley 8, Raft 8. **Thralls come in pairs:** 2 for 2 mana from one order (a new `batch` field on units). Buildings: Hall rebuild 6, Aerie 2, Granary 2. **A full game starts with the skirmish army** (the separate full-game troop list is gone), plus the Sovereign, Builder and Hall, with starting mana evening every side to 72: Skyhold 2, Cinder 2, Tidecourt 4 (its army gains a Siren), Thornwild 4 (it starts with an Elder again, for 8). Cinder's skirmish army is a Brute, 2 Imps, 2 Pyromancers and 6 Thralls; Thornwild's has 2 Treewalkers.
- **Thornwild starts without an Elder** (11 mana instead: having no buildings counts as a Hall in the starting budget), and **the Elder Mother calls up only Elders, Treewalkers and Stormcrows**; Elders call up Wolfkin, Spitters, Treewalkers and Threshers. The log says "calls up an Elder" (not "a Elder").
- **Buildings are cheap.** A Hall costs 5 to rebuild (was 10), and every other building less than a Hall: barracks 4 (was 8), Imp Pit 4 (9), Harbor 4 (10), Aerie 3 (4), Granary 3 (6), Rift Stone 2 (4), Bridge 2 (4); the Rift Anchor stays 12. **Thornwild's Rite costs 20** (was 15). Starting troops now stand on land near home: Tidecourt's swimmers used to be placed in open water, sometimes mid-map beside the enemy.
- **Full games start with an army.** Each side gets troops in front of its Sovereign, with the Builder (or Elder), the Hall and a little mana, all worth 50 (the Hall at its rebuild price; Thornwild has no Hall, so it gets more troops). Skyhold: a Gryphon, 2 Longbows, 2 Spearmen, 6 mana. Cinder: 3 Imps, a Pyromancer, 6 Thralls, 8 mana. Tidecourt: 2 Harpooners, 2 Reefguard, a Priest, 10 mana. Thornwild: 4 Spitters, a Treewalker (in the woods), 11 mana, and no Elder: having no buildings counts as a Hall. A faction file's `start.troops` lists them. The Overworld tutorial gives you 30 mana to practise building.
- **Cinder's skirmish army has a 6th Thrall** (60 mana).
- **Balanced skirmish armies**, 50–60 mana each, picked by round-robins on the five skirmish maps (40 games a pairing, both sides first): Skyhold 1 Gryphon, 3 Longbows, 4 Spearmen (52); Cinder 1 Brute, 4 Imps, 2 Pyromancers, 5 Thralls (59); Tidecourt 4 Harpooners, 4 Reefguard, a Priest (55); Thornwild 5 Spitters, a Treewalker, 2 Wolfkin (54). Win rates 53 / 50 / 55 / 42%. (Before, Thornwild's mix won almost nothing.) A faction file's `start.battle` lists its army.
- **Pyromancers cost 12** (was 8): their splash and fire are worth far more than their stats; the combat sims price them near 19.
- **The computer uses Gryphons.** It trains the best unit it can afford across all its buildings (before, the first building raised, usually the Hall, spent the mana before the Aerie got a look). Any computer raises its Aerie right after the barracks once the enemy fields fliers its Aerie's units outfight; Skyhold's own computers always build it second. **The Aerie costs 4** (was 10): Gryphons are dear enough.
- **Gryphon Riders rule the sky**: HP 13 → 21 and ×1.5 damage against fliers (ground and building damage unchanged). At equal mana they lost every fight against Imps (5 vs 11) and Stormcrows (6 vs 11); now they win every one, whichever side moves first.
- **Griffon Riders are Gryphon Riders** (id `sky-gryphon`). Old saves, online games and replays that name `sky-griffon` still load.
- **The Overworld tutorial stays in the Overworld**: no To Hell, turns just end (Hell has its own part). The enemy soldier now waits where both the Spearman and the Longbow can reach and strike it.
- **Hell shows Food income** beside Food (have / cap) and Mana income: what your gates and Granaries bring each turn, or +0 when you are full.
- **A new game menu.** One form, top to bottom: the kind of game (full game, Overworld skirmish, Hell challenge), your faction, then your opponent (a computer by name, hot-seat on this device, or online with an invite link), their faction and the map. Online games can be skirmishes. The two tutorials are one, in two parts: Hell leads straight on to the Overworld. Your online games are listed below, once you have some.
- **Skyhold's blurb** no longer claims the best air: they are down to earth, fortified and good builders, and gryphon riders provide air superiority.
- **Standing orders walk in the order you gave them**, so a column ordered front first no longer jams itself; a unit still boxed in tries again after the rest have moved.
- **Skirmishes against the computer no longer slow to a crawl** after a few turns: a killed or hidden unit's last animation never finished, so every computer move waited out an 8-second watchdog. The computer also ends a skirmish turn directly instead of asking for Hell.
- **The computer uses its boats.** When its walkers are cut off (or the rift is out at sea, as on Twin Isles), it buys a boat before anything else and saves up for one, rather than spending the mana on cheaper units; an empty boat fetches a builder to the rift and lands it there, so the rock gets a Rift Stone. Six-map draws fell (Twin Isles 15 in 64, was about half).
- **Skirmish, with real factions.** The menu's on-device section now offers a Skirmish (battle only) beside the Full match: pick the opponent (a friend or any computer), both factions and the map, and each side gets its Sovereign and a ready-made army worth 60 mana of its own fighters, with full art. No Hell, no building, no mana: End turn hands straight over. Twin Isles is left out (no boats in a skirmish). The old M2 skirmish with generic units is gone from the menu.
- **Smaller maps.** Every map is a third smaller (1600 × 1080, was 2400 × 1600), with unit speeds unchanged: armies meet sooner and there is less walking. Trails, creeks and River Delta's causeway keep their real width so the big units still fit; Twin Isles' islands and starts were re-spaced so its central rock stays out of bridge reach.
- **One rift per map again.** Dry Highlands and Deepwood had grown side rifts and Twin Isles one per island; every map now has its single rift in the middle (king of the hill). On Twin Isles it sits on a small rock in open sea, out of bridge reach, and the islands are a little narrower to keep it so.
- **Resign.** A Resign button beside the turn banner (press twice) gives the game to the other side, at any time, even on their turn online or before anyone has joined. The game-over screen says who resigned, and finished games fold into their own list in the online menu.
- **Boats.** Carriers can now hold several units (`capacity`). If a carrier sinks, everyone aboard drowns.
  - **Cinder Raft:** naval, a weak fixed attack (3), carries 5.
  - **Skyhold Galley:** naval and unarmed itself, carries 3. Its **Fighting deck** lets each unit aboard attack once a turn from it, with its own weapon and range (a Longbowman gives it 240); strikes back hit the Galley.
  - **Bridges launch boats.** There are no separate docks. Where no far bank is within 320, a bridge becomes a pier, 30 to 100 out from the near bank.
  - The client lists everyone aboard, with an Unload button for each.
  - The computer builds a bridge or pier only when its army is cut off, after its flier building. It buys a boat once 3 fighters are stuck at home; they walk to it, it waits a turn to fill, and they fight from its deck.
- **The Leviathan has flak.** It can now hit fliers, at 0.8 of its attack (6 damage), with its usual range of 260. Siege attacks couldn't touch fliers before. Tidecourt still has no flier of its own. New unit field: `vsAir`.
- **Siege power** (`vsBuildings`, a unit's damage multiplier against buildings and bridges):
  - Skyhold's units hit buildings 1.5× as hard (a Spearman does 5 to a Hall, was 3).
  - Builders are very weak fighters now (attack 1, was 2), except Skyhold's against buildings (×8: 5 to a Hall, was 1). The computer's Skyhold Builders knock down enemy buildings within reach.
  - Pyromancers burn buildings double (10).
  - Thornwild stays poor against buildings.
- **The computer adapts to the map.** It works out which of its units can actually get at the enemy (fliers always can; ships, swimmers and walkers depend on the water). When its ground army is cut off, as on Twin Isles:
  - it builds the buildings whose units can get there first;
  - it values units that can't reach at a quarter and buys up to 3 ferries;
  - it saves for a unit that can reach even while raided;
  - it attacks with a small strike force of units that can.

  It also skips buildings it can't place on the map (no Temple without water) and rift sites its builders can't get to. Draws on Twin Isles fell from 94 in 96 games to 47.

- **Skyhold starts with a Longbowman** beside its 2 Spearmen. Without anti-air it lost to Cinder's Imps (28% in sims). The economy is to be rebalanced later: in sims Skyhold now wins 70% against each faction.
- **Four new maps.**
  - **Dry Highlands:** no water at all, so Tidecourt has no Harbors or Fishing Boats and nobody builds Granaries.
  - **Twin Isles:** two small islands in open sea, too far apart to bridge, so fliers and ships carry the war.
  - **Lake Heart:** a great lake with the one rift on an islet at its heart.
  - **Deepwood:** forest everywhere but for clearings joined by trails, with lake glades, two ponds and a creek.

  Under the hood: two new terrain kinds that cut holes, `land` (islands in water) and `clearing` (glades in forest), and terrain now paints in the order the map lists it.

- **Pick any computer opponent.** Both opponent menus (Full match and Online 1v1) list Computer, Computer Easy, and the eight faction bots: each faction's "in character" bot and its "strongest" bot (the setup that won most in the simulator). A faction bot plays its own faction, so picking one sets the computer's side.
- **Pyromancer fire is unruly, and it burns your own side.** A fire lands up to 30 from where it was aimed, with a radius anywhere from 45 to 75 (it was always 60, exactly on target), and it burns every ground unit that ends a turn inside it, friend or foe. Aiming shows a faint outer ring for how far the fire might reach, and you get a warning when your own units are inside it. The computer won't light fire beside its own units unless the shot kills.
- **Cost formula calibrated in matches** (`docs/costs.md`). Paired Chimera runs tuned it: the range term goes up, Burn and Splash come down, Stiff goes up and Escape counts for nothing. A separate Chimera price scale (1.7×) makes generated factions break even (mean score 0.495). The balance SOP uses the formula, anchored to current prices; only the generator uses the scale. No unit prices changed.
- **Thornwild reined in for the scarcer food.** It starts with 8 mana (was 12), and Wolfkin cost 7 (was 6). With food halved it had won 72% of its games against the other factions; now it wins about 50%.
- **Food is half as plentiful.** A flat cap of 3 (was 6), then each gate adds +0.5 Food a turn and +1 cap (was +1 and +2). Granaries and Fishing Boats give the same as a gate: +0.5 and +1. Forage gives +0.5. Food now comes in halves. One gate: 2 to start, +0.5 a turn, up to 4.
- Cost formula from combat sims (`--mode costs`, `--mode costs-fit`; see docs/costs.md): equal-mana skirmishes between every pair of units give a sim-fair price for each, and a formula fitted to unit stats. No prices changed.
- Thornwild starts with 2 Thornspitters in place of the Wolfkin and the Stormcrow (still 30 mana).
- Faction bots: a flavour bot (the faction's style) and an optimal bot (the best in the sims) for each faction, picked by name in the simulator and as computer opponents. The match bot gained unit preferences, a build order, army stances (dug in, on the water, in the woods), strike reach and attack timing.
- **Tidecourt's Kelp Farm is now a Fishing Boat, and it moves.** It's an unarmed naval unit with 8 HP. A Coral-shaper launches it onto whatever water it stands beside, for 6 mana, so you choose the lake. While it lives it gives the same +1 Food a turn and +2 Food cap in Hell, so it's a target worth raiding. It comes with new painted art. The computer launches one after its rift stone, relaunches it if it's sunk, and keeps it at home.
- **Called-up units cost their plain price.** Thornwild's Elders (and now the Coral-shaper) no longer pay a 25% premium.
- **Thralls become a horde unit:** 1 mana, 2 HP, attack 4 (was 3 mana, 12 HP, attack 5). The new **Swarm** keyword caps any strike back at a Thrall at 1 damage, so one survives the counter-blow. It keeps Persist.
- **Starting forces worth 20–30 mana,** counting the Hall as 10:
  - Skyhold: Hall, Builder and 2 Spearmen (24).
  - Cinder: Hall, Builder, Imp and 6 Thralls (25).
  - Thornwild: Elder, Wolfkin, Stormcrow and Treewalker (30).
  - Tidecourt stays at 33 for now.
- **A Sovereign can rebuild a destroyed Hall** for 10 mana over 2 turns. The computer does this too.
- Fixed: a loose Overworld demon stood still when the army it was after was packed tightly. It now heads for open ground beside it.
- **Hell demons feel a gentle pull home.** A target's pull fades the farther it lies from where the demon started, and an idle demon drifts back toward its start. A deep-well harvest still draws one from anywhere, and the demon tutor shows how much a pull has faded. In the solo Hell sim, harvest recovers from 16 to about 23 and gate overruns drop from 0.6 to 0.13 a game.
- **Hell demons, reworked.**
  - **Move or strike:** each phase a demon moves or strikes, never both, and it can't strike in the same turn it walks up. A demon that approaches a unit always gives it a turn to get away, so a Warden or Delver can slip past one.
  - **Stillness:** a unit that stays still and isn't harvesting has no scent of its own.
  - **Sin and Larvae:** Sin on a well draws demons a little (+1 for every 4 Sin) and Larvae a bit more (+2). Demons eat a Larva beside them.
  - **No lairs:** demons have a starting position and roam freely. Lair pits are gone from the map, and a slain Overworld demon returns to where it started.
  - **Gates:** battering a gate is a strike too, and an idle demon won't loiter beside one.
  - **New colours:** red now means a demon strikes there next phase; orange means a demon will be beside it.
  - **Effect on the solo Hell sim** (greedy bot, 40 games): devoured 0.75 → 0.55 a game. But free-roaming demons reach the players' sides, so harvest falls from 26 to 16 and gate overruns rise from 0.05 to 0.6 a game.
- **Computer: closing the gaps the balance analysis found.**
  - **Gate-Shade:** Thornwild's moves toward richer wells, clear of demons. Before, the Hell bot never moved it. In the solo Hell sim this lifts Thornwild's income from 26 to 47 mana over 15 turns.
  - **Harbor:** Tidecourt now builds one.
  - **Saving up:** the bot saves for its best unit (a Leviathan, a Brute, a Gryphon) when it isn't under threat, instead of spending on cheap units every turn.
  - **Mixed armies:** each unit of a kind it already owns makes the next a little less tempting.
  - **Builders:** they fall back to the Sovereign when an enemy could reach them. Tidecourt went from about 5 Builders trained a game to 1.6.
  - **Late game:** from round 25 the army marches with what it has, so fewer games stall into draws.
  - The mix and the saving are bot options (`diversity`, `saveUp`), ready for per-faction bots.
- **Tidecourt buff: Delvers make no Sin.** Harvesting adds no Sin to the well (they still wash away 1 a turn), so a peaceful Tidecourt never hatches Larvae. Demons still smell the harvest.
- **Hell Food comes per gate.** A flat cap of 6, then each gate you hold (the main gate, a Rift Anchor's, Thornwild's Rite Gate-Shade) adds +1 Food a turn and +2 cap, on top of Granaries. One gate plays as before (+1 a turn, up to 8). A second gate now gives +2 a turn, up to 10. The solo sandbox is unchanged. Engine: `foodRation`, `foodCap`, and the `food.perGate` tuning.
- **Fixed:** the Overworld tutorial said the rift pays mana and that the Anchor is a way to win. Rift stones give no mana; the Anchor opens a second gate in Hell. The design doc no longer mentions a rift mana trickle.
- **Tutorial guides.** A grey-bearded Skyhold veteran leads the Overworld tutorial. A horned guide with a lantern of mana crystals leads the Hell tutorial. A small portrait of her sits beside the demon tutor's explanations in Hell.
- **Online play survives flaky connections.**
  - The client pings every 5 s. A link with no answer in 4 s (or a connection with no welcome in 6 s) counts as dead and is replaced, so a sleeping phone or a Wi-Fi switch no longer leaves a "connected" socket that hears nothing.
  - Reconnects use jittered exponential backoff (up to 10 s), and retry at once when the browser comes back online or the tab wakes up.
  - Moves made while disconnected are queued and sent in order on reconnect. The server still checks each one's version, so a stale move is rejected and the game resyncs.
  - The banner says "Reconnecting…" (and that your moves will be sent). The socket status shows a smoothed round trip and the queue.
  - The server pings every socket every 30 s and drops the ones that have gone silent.
- **Replays.**
  - The menu gains a **Replays** page with your last 5 finished offline matches. You can also open a replay file there (button or drop).
  - Game over has a **Watch the replay** button. Online games come from the server once they've ended.
  - The viewer plays both sides from the log, with the same animations, camera pans and captions as the computer's turns. It sees everything, hidden Treewalkers included.
  - Controls: restart, back or forward a turn, play/pause, step, speed ½× to 8×, a scrubber, and Download.
  - Simulator: `--replays <dir>` saves every game as a replay file.
  - Engine: `MatchReplay`, `parseReplay` and `ReplayCursor` (checkpoints every 40 moves, for quick jumps back).
  - The server's `/replay` now returns the opening snapshot and the players' names.
- **Tutorials, one per world**, from the top of the menu.
  - **Hell:** spawn a Delver, end the turn, claim a well, read the red hexes and the demons' gaze (and the demon tutor), harvest, then a word on Wardens, Heat and Sin. It runs on a fixed board.
  - **Overworld:** a match as Skyhold against a Cinder Throne that only passes, with an enemy soldier placed nearby. Strike, build, train, go To Hell, harvest and come back, then rifts and the Anchor.
  - A step panel moves on by itself once you've done each thing, with Back, Skip and close.
  - New `passive` match bot. Engine: `addOwUnit` for scenarios.
- **Heat and Sin come alive in Hell.**
  - Hot hexes shimmer and shed embers, more for hotter hexes.
  - A sinful well glows violet, pulsing faster as it nears a hatching, with motes circling once it's close.
  - Held still with Reduce motion on. Drawn only while there's Heat or Sin, at about 30 frames a second.
- **Demon gaze and the demon tutor.**
  - In Hell, each hunting demon shows its gaze: a dotted red line to what it's after, ringed, with the strength of the pull.
  - Hover a demon (or tap it on a phone) and the panel explains its next move in plain words: what it's going for and how far away, the pull piece by piece (a unit +1, harvesting a 4-mana well +3, Bloodied, Heat, Hellsworn), and how far that pull carries. It also covers drifting, heading home, and wanderers passing through.
  - Engine: `attractionParts`, `noticeRange` and `explainDemon`.
- **The computer plays fairer and uses more of its kit.**
  - It no longer sees your hidden Treewalkers: it plans on what it can see, and drops a plan that bumps into an unseen one.
  - Pyromancers with nothing to hit set the ground alight between them and enemies closing in, or once they've moved.
  - Thornwild ferries a land unit across the water with a Thresher when the walk round is much longer, landing it near the nearest enemy.
- **Risen demons look like Hell's.** In the Overworld a demon is now Hell's painted demon on a dark base ringed in red, or the black disc with burning eyes when art is off. A ring of ember gold shows it's bound by a Pact.
- **Scent replaces the greed lure.** No more special "lured" demons. Harvesting simply makes a Delver more attractive (a deep well: +3), and strong attractions carry farther: each point above 2 is noticed 3 hexes farther away and draws a demon 3 hexes past its territory. So a deep-well harvest usually brings a demon, unless something juicier like fresh Heat is closer to it. The gold $ is gone.
- **Tidecourt swims fast.** Tidecourt units (ships included) move at double speed in water, through a new `water` stride. Bridge decks don't count as water.
- **Home ground.** Tidecourt now starts afloat in the nearest lake on its half, with its Hall on the shore, and Thornwild starts in the nearest forest. Skyhold and Cinder start as before. Faction files gain `start.home` (`land`, `water` or `forest`). The mirror test now has each seat play against a passing opponent, because forward starts let the first moves meet.
- **Pyromancers set fires.**
  - "Set fire" attacks open ground within range (using the attack and ending the move), leaving burning ground for two turns, so several Pyromancers can lay a wall of fire.
  - Fire does double damage to flammable things: Treewalkers (new `flammable` keyword) and bridges, which now also burn when enemy fire covers them.
  - Bridges drop to 2 HP for every faction.
  - Roadmap: two bots per faction (flavour and optimal), planned with the balance pass.
- **Granaries need good land.** A Granary must have water and a forest each within 150 of its edge, so you can't spread them anywhere. The placement ghost says what's missing ("needs a lake close by"). Building files gain `nearWater` and `nearForest`, and the computer searches for a legal site.
- **Choose where new units stand.**
  - Hover a train button (on a building, or on an Elder or Sovereign that calls up units) to see that unit's full stats.
  - Pick the button and the unit stays selected: its card stays up, a green ring shows how far out it can go, and a ghost follows the pointer. Tap a spot to place it there.
  - Picking the same button again puts it on the first clear spot, as before. Esc cancels.
  - Train commands take an optional position, and the server checks it.
- **Greed draws demons.** A Delver on a deep well (4 mana a turn) now draws the nearest demon from across Hell, past its usual territory. Its plan is marked with a gold $. Only Heat or Sin the demon already senses keeps it at home, and one demon answers each greedy harvest. The Overworld help no longer mentions cliffs.
- **Terrain slows you down.**
  - Forests still cost double to cross, but Thornwild now moves through them at full speed.
  - Beaches (land within 40 of water) cost half again, except for Tidecourt.
  - The Cinder Brute is too bulky to enter forests at all.
  - Faction files gain `stride` (`forest`, `beach`) and units gain `bulky`. The unit panel and the Encyclopedia list these rules.
- **No more cliffs.** The rocky outcrops are gone from both maps. Fliers keep their edge by crossing water freely, and melee attacks still can't reach them.
- **Closer opening camera.** A match opens zoomed in on your starting force, filling about half the screen, with the other half showing the ground ahead toward the enemy. Hell still opens showing all of Hell.
- **Treewalkers really hide.** A camouflaged unit in a forest is now invisible to its enemy: it isn't drawn, can't be hovered or clicked, doesn't show in threat zones, and the computer's moves with it get no camera cue ("moves in the woods"). Online, the server doesn't even send it. It shows up when an enemy unit comes within 80, when it strikes (an ambush gives it away until it next moves), or when it leaves the trees.
  - Fix: the animation clock (from Reduce motion) started at zero, which broke two animation unit tests. It now matches the wall clock at normal speed.
- **Easier to follow, and a stuck-turn fix.**
  - Hell's demon phases play slower: each opens with a "Demon phase 1/2" title and a pause, demons walk at about half speed with a beat after each one, and their blows last longer. Player moves are unchanged.
  - Pressing To Hell with standing orders now stays in the Overworld while those units march, then goes down to Hell.
  - Fix: during the computer's turn you could select its units (and get the move flag), because input was open and the "active" units were the computer's. Taps and keys are now ignored until it's your turn.
  - Fix: the computer's turn could stall waiting on an animation. A watchdog moves it on after 8 seconds, and a turn with no legal command now says so instead of stopping silently.
- **Accessibility.** New options in Settings:
  - **Reduce motion** (on by default if your system asks for it): animations play three times as fast on a steady clock, the camera jumps instead of gliding, and idle sway stops.
  - **Team marks:** a badge on every piece whose shape says whose it is (Blue ●, Red ■, demons ▲), in the Overworld and in Hell, so colour isn't the only cue.
  - **High contrast** panels, and **text size** (Normal, Large, Larger) for the panels; the board itself doesn't scale.
  - **Keyboard:** arrow keys pan, <kbd>+</kbd>/<kbd>-</kbd> zoom, alongside the existing Tab, Enter, Esc and P. Focused controls get a clear outline.
  - **Screen readers:** each new turn and phase is announced, the logs are marked as live logs, and the board has a label.
- **Sound and music, with settings.** Everything is synthesised live with WebAudio, so there are no sound files.
  - Effects for moves, melee, arrows, magic, siege, splashes, deaths, building, training, healing, Hell spawns, harvests, gate hits, overruns, demons, the start of each turn and victory. A burst of events is spaced out, and repeats of the same sound are capped.
  - Generative music: a warm modal loop in the Overworld, a low drone with a heartbeat in Hell, and a gentler one on the menu. It crossfades as you switch worlds.
  - A **Settings** dialog (button in the corner, in the menu, or the <kbd>,</kbd> key): mute, plus master, music and effects volume. Settings are saved in the browser.
  - Sound starts on your first tap or key press (browsers require that). Automated test browsers stay silent unless the URL has `?sound=1`.
- **M9: Demons rise.** Demons now break into the Overworld.
  - **Gate overruns raise a demon** near the gate's owner: by their Rift Anchor for a second gate, or a little way out from their start for a main gate. The overrun still pays its mana burst: letting a gate fall is a real gamble now.
  - **Risen Demon:** big (radius 28), 40 HP, hits for 10 with Splash, slow. Hostile to everyone, drawn with a ring of violet spikes. After each turn of the player who let it out, it smashes the nearest unit or building within 450, or lumbers toward the biggest army. It can be killed, and it can kill a Sovereign.
  - **Cinder's Pact of Embers:** select your finished Rift Anchor and press Pact of Embers (30 mana) while a Hell demon is within 2 hexes of one of your open gates. The demon is dragged out of Hell, clearing the way for your harvesters, and climbs out at the Anchor under your command for 3 turns (ember-gold spikes). Then it breaks free and turns on everyone, you included. One at a time. If it's killed, it sinks back to its lair in Hell. New match command `pact`; the bot uses it when it can.
  - In 32 bot games (normal vs normal, every pairing), overruns raised 10 demons, which killed 14 units; the bots never managed the Pact's setup.
  - No painted art for the demon yet (placeholder token with an Ω).
- **The Thornwild bot uses the woods.** When it moves, a unit whose faction the woods shield will stop up to 40 points short of the best spot to stand in a forest instead. (Ferrying with the Thresher is still to come.) Matchup sims with the one-rift maps, 10 games per pairing, normal bots: Concord 49%, Cinder 70%, Tidecourt 19%, Thornwild 45%. The balance pass waits until the Overworld demons are in.
- **Play the computer online.** The online menu has a new Opponent choice: a friend (invite link, as before), Computer, or Computer, Easy. Against the computer the match starts at once. The server plays the computer's turns one command at a time (600 ms apart, `MANA_AI_DELAY`), streaming them to you like a human opponent's, and picks up an interrupted computer turn after a restart. Your games list shows these matches too.
- **Queued builds.** While placing a building, tap anywhere you could build, even far from the builder (the spot shows gold instead of green). The builder walks there at the end of each turn and starts building the turn it arrives. If you're short of mana when it gets there, it waits; if the site becomes impossible (someone builds on the rift first), it gives up and the log says why. A dashed gold ring marks the site, the panel shows "Queued: build a Barracks · on the way" (or "waiting for 8 mana"), and Cancel job drops it. Moving the builder by hand also cancels it.
  - Elders (and the Thornwild Sovereign): give one a far-off flag, then its call-up buttons read "… at flag" and call the unit up when it arrives.
  - New engine command `queue`.
- **One Rift Stone per map: king of the hill.** Both maps now have a single rift, in the middle. Whoever builds a Rift Stone there (or claims it, for Thornwild) can raise the second Hellgate.
  - River Crossing keeps the one at the middle ford.
  - River Delta's lagoon is now split by a land causeway that carries the rift. Each half of the lagoon joins one player's inlet, so fleets no longer sail from base to base; they meet on either side of the causeway.
  - The bots build a Barracks before sending a builder to the middle. The Thornwild bot's Elder Mother performs the Rite there once her army outnumbers the enemy's around it, and keeps saving for it while she stands on the rift.
  - Bots aiming at a point on a nav-cell edge (like the map centre) now aim at the cell on their own side, so mirrored maps still play as mirrors.
- **Matches survive a reload.** An offline match (hot-seat or against the computer) is saved in the browser after every change and picked back up when the same URL is opened again, so restarting the dev server (which makes the page reload) no longer ends your game. A "Resumed your game" note says so. The five most recent matches are kept; a finished match is forgotten. Add `&fresh=1` to the URL to start that match over. Online games already lived on the server.
- **Thornwild: the woods shield them.** Each hit on a Thornwild ground unit standing in a forest does 1 less damage, never below 1. Attack previews show it, the unit panel says "woods −1 dmg", and the faction blurb mentions it. It's a new faction setting, `forestGuard`, so mods can use it too. The bots rarely fight in forests (3 of 95 hits on Thornwild in a sample of bot games), so the balance sims barely register it; 1 is a cautious start.
- **Painted bridges.** Concord, Cinder Throne and Tidecourt bridges now use their own painted deck textures. Each is laid across the deck and repeated along it, with a thin owner-coloured edge. Textures live in each faction's art folder as `<prefix>-bridge.webp`. The art tests now expect them.
- **Thornwild's Thresher.** A pike-shark of the rivers, called up by an Elder or the Sovereign standing near water (12 mana).
  - Water only, fast (move 300), with a heavy bite (attack 7, melee) against ships and anything on the shore.
  - **Carry:** one ground unit can climb aboard, either by tapping the Thresher with the unit selected or with the Board button. It rides off the map and comes ashore beside the Thresher with Unload, then a tap on a green landing spot. Landing uses up the rider's move, but it can still strike from the beach.
  - If the Thresher dies, its rider drowns; if that's the Sovereign, the game is lost.
  - New engine commands `board` and `unload`, keyword `carry`. The bot calls at most one Thresher and doesn't ferry troops yet.
  - Painted art, empty and with a rider.
- **Art tests.** Two new art tests, Concord vs Cinder Throne and Tidecourt vs Thornwild, load everything and check that every unit, building and Hell piece of all four factions, plus the shared Hell pieces and terrain, has its picture. The online test is back to the default timeout.
- **Camera returns home:** after the computer's turn, the Overworld camera glides back to your army. If the army is too spread out to fit at a readable zoom, it frames your Sovereign instead.
- **Hell income:** a new HUD stat shows next turn's harvest (Delvers on clean wells). It previews a hovered move and flashes green or red when a move changes it.
- **Online loading:** for online games, the art waits until after the join step, so the game lookup isn't queued behind the image requests.
- **Watching the computer play.**
  - **Hell animates:** pieces walk hex by hex, spawns fade in, strikes and bites flash, and harvests float up. A demon phase plays one demon at a time. Demon plans and danger marks come back once the playback ends.
  - **Marker first:** before each computer action, a gold marker pulses on the piece, with a line to where it's going or what it's hitting.
  - **Caption:** the banner names the action, for example "The computer trains a Cinder Thrall".
  - **Zoom:** in the Overworld, the camera zooms in to follow the action when the view is too far out to make out the pieces.
  - **Demon phase:** against the computer, the view stays in Hell until the demon phase has finished playing.
- **Faster join:** the art now loads in the background, so the online join dialog no longer waits for it.
- **Playtest fixes.**
  - **Closer starts:** on both maps the halls start about a quarter closer, 1600 apart instead of 2200, so armies meet sooner. River Crossing's start moved clear of the west pond.
  - **Easier to inspect enemies:** the whole painted figure is clickable and hoverable, not just its base, and fliers too. Hovering shows the details card.
  - **Followable computer turns:** the computer waits for each animation to finish, then pauses (700 ms after a move or attack) before its next action. Before an Overworld move or attack, the camera glides to it if it's off-centre.
- **E2E tests play without art.** Automated browsers skip loading the pictures (`?art=1` turns them on, `?art=0` turns them off anywhere). With them, the two-device online test's join dialog sat behind a few megabytes of downloads and timed out in CI.
- **Painted terrain and projectiles.**
  - **Terrain:** grass, water, forest and cliffs are painted textures. Shores, forest fringes and rubble follow the polygon edges, but edges where two pieces of river meet get none. Burn zones show as charred, ember-lit ground. \`scripts/terrain-art.py\` builds the textures from the generated set, colour-matching each fill to its edges.
  - **Projectiles:** each shooter has its own: arrows, a harpoon on a line, a wind swirl, a fireball with a trail, a water orb, song notes, a thorn volley, a lightning bolt, and the Leviathan's arcing waterspout. Shots leave from and land on a painted figure's chest, and end in a short impact burst. Close-range magic units (Gryphon Rider, Imp, Tide Queen, Stormcrow) lunge and burst on the target.
- **Painted Hell.** Hell's pieces are painted:
  - **Per faction:** each faction has its own Delver, Warden and Gate. Thornwild's Gate-Shade is a drifting antlered portal.
  - **Shared:** Resident and Wanderer demons, the Larva, the Husk, and three sizes of mana well.
  - Pieces stand on owner-coloured bases. The standalone Hell sandbox uses the generic Delver, Warden and Gate.
- **Painted buildings.** All 18 buildings for Concord, Cinder and Tidecourt are painted. A painted building stands on an owner-coloured footprint and rises above it, and clicking anywhere on it selects it. \`key-sprite.py --building\` fits a building to the frame.
  - **Faster menu:** the menu no longer waits for the art to load, so its buttons work right away.
- **Painted sprites for every unit.** All 25 faction units now have painted art (Concord, Tidecourt, Cinder Throne and Thornwild). Buildings, terrain and Hell pieces are still vector.
  - **Keying:** \`key-sprite.py\` now keeps transparency an image already has, and still despills the edges.
  - **HP bars:** they sit above each painted figure's head, by size class (fliers included).
- **First painted sprite: the Concord Spearman.**
  - **On the map:** painted PNG sprites stand on an oval base like a miniature, with the HP bar above their heads, and the figure itself is clickable. They animate like the rest (walk, lunge, hit flash, facing).
  - **Loading:** a faction's \`art/<id>.png\` replaces its SVG automatically.
  - **Keying:** \`scripts/key-sprite.py\` turns a generated image on flat magenta into a game-ready 256 px sprite. It keys out the background with a soft, despilled edge and puts the feet on the shared baseline.
  - **Spec:** \`docs/sprites.md\` is updated to the 256 px frame, the keying step and a "painted" status.
- **Animations** (Overworld), driven by game events so the engine is unchanged:
  - **Moving:** units walk their path with a small step hop and face the way they move.
  - **Strikes:** melee lunges at its target; ranged, anti-air, magic and siege fire a projectile (arrow, bolt, orb, or a lobbed shot).
  - **Hits and deaths:** a hit unit flashes red and shakes, retaliation plays back the other way, and fallen units fade out where they fell.
  - **Spawning and idle:** trained, called-up and converted units pop in; idle units bob gently, fliers more.
  - A unit's strike waits for its own walk, so move-and-strike reads in order. AI and online turns animate the same way. Off with the OS reduced-motion setting.
- **`docs/sprites.md`:** the sprite specification for painted art. It covers the style guide, technical spec (frame size, baseline, sheets), animation list, image-model pipeline and prompts, and every unit, building, Hell piece, terrain, effect and UI asset needed. Its tables are generated from the faction data by `npm run sprites-doc`, and a painted Wolfkin pair sets the quality bar.
- **Art, first pass:** every unit and building of the four factions has a picture: bold, flat-shaded SVG with a palette per faction. On the map, units stand on dark tokens ringed in the owner's colour (the Sovereign keeps its star) and buildings on dark tiles. The pictures also appear in the details card and the encyclopedia. Each faction's art lives in `factions/<id>/art/<defId>.svg`, next to its data. Hell pieces and terrain are next.
- **Encyclopedia** (menu → Encyclopedia, or `?mode=codex`): every faction's units and buildings with stats, abilities, matchups (from the damage table), where each is trained, faction Hell traits, the full damage table, and the Hell pieces. It's generated from the faction data, so it can't drift.
- **Unit details in game:**
  - Hovering any unit or building, yours or the enemy's, shows a details card by the pointer: live HP, owner, faction, stats, strengths and weaknesses, and abilities.
  - With nothing of yours selected, clicking an enemy pins its details in the bottom panel, rings it, and outlines in red how far it could move next turn, plus its attack range. Esc or clicking empty ground clears it.
  - Every details card links to that unit's encyclopedia entry.
- **Multi-turn move orders:**
  - With a unit selected, click beyond its reach this turn to give it a standing order. Hovering shows the dashed route and how many turns it will take.
  - At the end of each Overworld phase (on entering Hell, or at end of turn in a skirmish), units with orders walk as far along their route as they can, until they reach the flag.
  - Cancel order on the unit panel stops it, and moving the unit by hand replaces the order. Your units' orders are drawn as dashed routes with a flag.
  - New commands: `order` and `cancelOrder`.
- **Treewalker camouflage** (new `camouflage` keyword):
  - **Start:** Thornwild's Treewalker starts in the forest on its own half nearest the enemy (new `"forest": true` start-slot option).
  - **Camouflage:** in a forest, only enemies within 80 can attack it, so archers can't pick it off from range. It's drawn faded and ringed with leaves; full hiding waits for fog of war.
  - **Forest ambush:** its attacks from a forest draw no retaliation.
  - **Bot:** a camouflaged Treewalker lies in ambush until the army marches or an enemy comes close.
- **Balance pass, part 2:**
  - **Thornwild bot:** claims rifts only on its own half (lone claimers deep in enemy land were picked off). It saves for the Rite only when no enemy army is near. The Elder Mother falls back to the army if enemies close in before the Rite.
  - **Stormcrow:** tougher, 11 HP and 4 attack (was 8 and 3).
  - **Results** (win %, all pairings, 8 games a seat): Thornwild **42%** on River Crossing (was 19%) and **31%** on the Delta (was 27%). Concord 47/50, Cinder 42/23, Tidecourt 28/39. The weak spots are now Tidecourt on River Crossing and Cinder on the Delta.
- **Bot plays Thornwild properly (balance pass, part 1):**
  - **The Rite:** the Elder Mother now walks to a safe claimed rift and performs it, after saving 15 mana. The bot never did before: it never moved the Sovereign, and its call-ups spent every mana. Without the Rite's second gate, Thornwild was stuck at Hell's 5-unit cap while the others reached 9.
  - **Starting army:** Thornwild now also starts with a Treewalker. Cinder starts with four fighters and a hall that trains at normal price; Thornwild had three, and pays 25% extra per call-up.
  - **Results** (all pairings, 8 games a seat, mirror matches included): Thornwild wins **19%** on River Crossing (was 14%) and 27% on River Delta (unchanged). Concord 50/48%, Cinder 55/38%, Tidecourt 33/38%. Thornwild is still the weakest; the balance pass continues.
- **Fix: seat balance.** On River Delta the west start won about 65% of bot games, whichever seat took it (swapping the starts flipped the result). Taking the first move turned out not to matter. Two causes:
  - **Starts on nav-cell edges:** the starts (260, 800) sat exactly on a 20px cell edge. `floor` puts a point and its mirror image in cells that aren't mirrors, so the two seats' path grids were offset by a cell. Starts are now on cell centres. Point-to-cell lookups (`cellCoord`) now send a point on an edge to the map-centre side, so mirrored points always land in mirrored cells.
  - **Tie-breaks:** the bot broke ties by scan order. It now breaks them by each unit's way toward the map centre.
  - **Result:** both seats now open with exact mirror moves, checked by a test for every map and faction. Seat 1 wins about 50% on both maps (55/45/54/44% across seed sets), with no seat bonus needed. River Delta's lagoon was also not quite point-symmetric, now fixed.
- **Fix: Hell could fill up with wanderers and freeze the match.** Wanderers block each other, so in long games they jammed in the middle of Hell. They never reached their exits, and new ones kept arriving. Sim games ended with 13 wanderers, no harvesting and no income for either side, for 100 rounds. Now there's only one wanderer at a time, and a boxed-in wanderer fades out after 2 phases.
- **Bot economy fixes:**
  - The Hell bot no longer spawns Wardens forever while it has no Delvers.
  - It clears Larvae camped at its gate first.
  - The Overworld army attacks when it's clearly stronger, even below its usual army size.
- **Shorter matches:** with these fixes, sim matches (Normal mirror, all 16 pairings, 3 seeds) take a median of **40 rounds**, down from 52, with 1 draw in 48 (the 120-round cap).
  - Raising Hell yield made games _longer_, so yields stay as they are.
- **Hellsworn, now double-edged:** Cinder units in Hell still draw half the demons' attention while unhurt, but once Bloodied they draw **twice as much** as anyone else's (tuning `heat.hellswornBloodiedMult`). A fight in Hell lights a Cinder unit up.
- **A smarter computer, at two levels:** **Normal** focus-fires on wounded enemies, strikes on the move (`moveAttack`) and pulls back badly hurt units toward a healer or its Sovereign. **Easy** does none of that and waits for a bigger army before attacking. In the sim, Normal beats the same bot without these tactics 15–7 (2 draws) and Easy 14–9 (1 draw), over 24 mirror matches across all four factions.
- **Play against the computer:** the full match menu has an Opponent picker: Computer (Normal or Easy, plays Red) or Hot-seat. The computer plays its whole turn in both worlds a step at a time, so you can follow it, and there's no pass-the-device screen. The banner shows whose turn it is. In the URL, `ai=p2` (or `p1`, or `p1,p2` to watch) sets which seats it plays, and `aiDelay` sets its speed in ms.

## v0.7 — M7: Thornwild

- **Thornwild**, the fourth faction, has **no buildings**. Units (all `thorn-*`): the **Elder Mother** (Sovereign), **Elders** (mobile trainers that Forage), Wolfkin (fast, Dash and Persist), Spitters (ranged), Treewalkers (Fortify) and Stormcrows (air, Escape). It starts with 12 mana and a small army instead of a hall.
  - **Calling up units:** the Elder Mother and Elders train units beside themselves, as their action, at a 25% mana premium. These are buttons on the unit panel.
  - **Forage:** an Elder in a forest spends its action for +1 Hell Food.
  - **Rift claims:** a Thornwild unit on a rift site at the start of your turn, with no enemy there, claims it (a ring in your colour). The claim lasts until an enemy ground unit ends a turn on it.
  - **The Rite:** the Elder Mother on a claimed rift spends 15 mana to raise a second Gate-Shade in Hell (Thornwild's Rift Anchor). Enemy ground units ending a turn on it break it.
  - **Gate-Shades in Hell:** Thornwild's gates wander. Tap your Gate-Shade, then a highlighted neighbouring hex, to move it 1 hex a turn. An overrun shade re-forms at home.
- **Move and strike in one click:** with a unit selected, click an enemy that's out of range and the unit steps to the cheapest spot in range and attacks. Hovering the enemy previews the path and the damage. This is the new `moveAttack` command.
- **Fix:** melee units sometimes couldn't get close enough to strike. When a path had to bend (around another unit, terrain or a forest edge), the nav grid refused any spot touching an enemy, because that spot's grid cell counted as blocked. Paths can now end there.
- **All mana comes from Hell.** Rift Stones and claims no longer pay mana. A Rift Stone is now cheap (4 mana, 1 turn) and its only job is to host a Rift Anchor.
- **Tidecourt builds on water:** its strongest buildings, the **Tide Temple** and the **Coral Harbor**, must be built afloat on open water (the new `onWater` building field). A Coral-Shaper wades out to raise them. Tide-Priests are now amphibious, so the Temple can train them onto the water.
- **Modding:** new fields `trains` (on units), `onWater`, `claimsRifts` and the `forage` and `rite` keywords. `manaIncome` is gone. A faction can have no buildings.
- **Sim** (`--matchups`, 6 games a seat per pairing):

  | Faction         | River Crossing win % | River Delta win % |
  | --------------- | -------------------- | ----------------- |
  | Skyhold Concord | 60                   | 56                |
  | Cinder Throne   | 48                   | 21                |
  | Tidecourt       | 35                   | 48                |
  | Thornwild       | 10                   | 21                |

  The bots play Thornwild poorly: they call up units one at a time and don't use the Rite well. That's for M8's AI and balance pass, along with Cinder on the Delta.

## Faction folders

- **Each faction is one folder:** `packages/engine/src/factions/<id>/` holds a single `faction.json`, with all its units, buildings, start and Hell traits, plus a short README. There's no code in it.
  - **Editor support:** a generated `faction.schema.json` gives autocompletion and inline errors.
  - **New guide:** [docs/modding.md](docs/modding.md) explains how to add a faction and lists the full vocabulary (stats, keywords, building roles, Hell traits).
  - **New tests:** they fail if the schema file is out of date or a faction folder isn't registered.

## v0.6 — M6: Tidecourt and water

- **Tidecourt**, the third faction: the Tide Queen (amphibious, Heal), Coral-Shapers (amphibious builders), amphibious Reef Guards, anti-air Harpooners, **Tide-Priests** (Heal), **Sirens** (Convert) and naval **Leviathans** (siege, Splash). It builds a Tide Temple and a **Coral Harbor** (must be on the shore; launches ships onto the water).
- **Water:** units now have a movement domain. Ground units stay on land, naval units stay in water, and amphibious units go anywhere except cliffs. Pathfinding keeps a clearance field per domain.
- **New actions:** **Heal** (+4 HP to wounded friends within 110) and **Convert** (take over an enemy at 40% HP or less, never a Sovereign). Both are buttons on the unit panel.
- **Bridges** (all building factions): tap water near a builder and the bridge spans the narrowest crossing through that point (up to 320). Once finished, armies cross it and ships can't pass under it. A bridge is fragile (6 HP, attackable along its whole deck), and when it falls, ground units on it drown.
- **Cleansing** (Tidecourt in Hell): tap a Husk next to your unit to cleanse it, with no Heat and no fight. Tidecourt Delvers wash 1 extra Heat from their hex every demon phase and drain 1 Sin a turn from their well.
- **River Delta**, a new map: a central lagoon with channels and fords (armies cross at the fords, ships can't) and an inlet near each base. Pick the map on the menu for hot-seat and online games. The sim takes `--map`.
- **Less Food in Hell:**
  - **Sandbox:** 8 Food to start and 8 more at the start of turn 10, with no per-turn ration. The HUD shows the next resupply.
  - **Full matches:** 2 Food to start and +1 a turn (was +4). Unspent Food carries over up to a cap of 8. Each Granary gives +1 Food a turn (was +2) and +2 to the cap.
- **Bots:** they steer by path distance for their movement domain, so they walk round water to the fords. They heal and convert. Ranged units keep at range measured along the path.
- **Fixes:** the menu scrolls when it's taller than the screen. Ford rift sites moved to the riverbank, because a Rift Stone on a ford blocked it.
- Tests: 89 unit tests (domains, fords, harbors, Heal, Convert, Cleansing, bridges and drowning, lean Food) and 18 Playwright tests.

**Sim findings (greedy bots, 10 matches per pairing, 60-round cap):**

| Map            | Concord win % | Cinder win % | Tidecourt win % | Note                                   |
| -------------- | ------------- | ------------ | --------------- | -------------------------------------- |
| River Crossing | 48            | 70           | 22              | Tidecourt is weak on a mostly-land map |
| River Delta    | 47            | 48           | 45              | Seat 2 wins 85 of 90 decisive games    |

Two balance problems to fix in M8:

- **Tidecourt on land maps.** The bots don't build Harbors or use ships yet, so they leave Tidecourt's water strength unused.
- **Seat 2 on River Delta.** The map is point-symmetric, so the bias is probably timing at the fords: the first army to arrive gets caught crossing.

## v0.5 — M5: Concord vs Cinder

- **Two factions**, each with its own roster, buildings, start and Hell trait:
  - **Skyhold Concord**: Spearmen, long-range Longbows, Windcallers (anti-air), and fast Gryphons that can **Dash** (attack, then keep moving) and **Escape** (move after attacking). In Hell its Delvers are **Light-footed** and move 2.
  - **Cinder Throne**: cheap **Persist** Thralls (a kill earns another attack), **Burn** Pyromancers (they leave fire for two turns that hurts enemy ground units ending a turn inside), **Ambush** Imps (their attacks never draw retaliation) and Brutes. In Hell its units are **Hellsworn** (half the demon attraction unless Bloodied), and Wardens can make an **Offering**: sacrifice themselves to put +5 Heat on a hex up to 3 away, to lure demons onto an enemy.
- **Faction data is a versioned zod schema** (`FactionSchema` v1, with cross-checks such as "every unit a building trains exists" and "exactly one Sovereign"). The built-in factions load through the same validator a mod will use (M11).
- **Pick factions**: on the menu for hot-seat (`?mode=match&f1=concord&f2=cinder`) and online. The creator picks when making the game; the invite link opens a **Join** dialog where the opponent picks their name and side. The joiner's pick rebuilds the opening (nothing has been played yet).
- The bots build by building _role_, so they can play any faction, and they **counter-buy** (they favour units that do well against the enemy's armour mix).
- **Sim:** `npm run sim -- --mode match --matchups --games 20` plays every faction pairing in both seat orders and prints win rates. `--factions concord,cinder` sets the factions for a normal run.
- Tests: 78 unit tests (faction validation, asymmetric starts, faction build limits, Light-footed, Hellsworn, Offering, Persist, Ambush, Burn, server faction picks) and 17 Playwright tests (picking factions from the menu, joining with a faction).

**Balance (greedy bots, 20 matches per pairing, 60-round cap).** The first data had Concord winning 34 of 40 cross-faction games, because Cinder's army couldn't answer Gryphons. Changes: Longbow range 300 → 240; Thrall 10/4 → 12/5; Imp 7/3 (6 mana) → 9/4 (5 mana); Pyromancer range 220 → 260 and attack 4 → 5; the Cinder Hall also trains Pyromancers. After those changes:

| Seat 1 vs seat 2   | Seat 1 wins | Seat 2 wins | Draws | Rounds |
| ------------------ | ----------- | ----------- | ----- | ------ |
| Concord vs Concord | 8           | 6           | 6     | 55     |
| Concord vs Cinder  | 8           | 7           | 5     | 49     |
| Cinder vs Concord  | 13          | 4           | 3     | 46     |
| Cinder vs Cinder   | 4           | 11          | 5     | 48     |

Across both seats Cinder now wins 44% of its games and Concord 33% (the rest are draws). That's close enough for M5. It still needs a human playtest, and real balancing is M8.

## v0.4 — M4: Online 1v1

- **Play online**: from the menu, set your name and click **New online match**, then send the invite link (the **Copy invite link** button). Your opponent opens it on their device and the match starts. Each side sees the other's moves live.
- **Server-authoritative**: the server validates seat, turn, version and the engine rules for every command. Clients get a `viewFor` view with the seeds and RNG stripped, so demon tie-breaks and wanderers can't be predicted.
- **Persistence**: SQLite through Node's built-in `node:sqlite` (no native dependencies). It holds guest players (only a token hash is stored), games, seats with invite codes, the command log and snapshots. Games survive server restarts: latest snapshot plus replay.
- **Async and reconnect**: close the tab and come back later. The socket reconnects with backoff and re-subscribes. **My games** on the menu lists your matches with "Your turn" badges.
- **Replays**: once a game ends, `GET /mana/api/games/:id/replay` returns its seed and command log. `replayMatch` rebuilds it exactly (tested).
- The phase banner says whose turn it is ("Your turn", "Their turn", "Demons are moving…"). There's no pass-the-device screen online.
- Tests: 67 unit tests (store rules, restart and replay, the REST + WebSocket flow, view redaction) and 16 Playwright tests (two browsers: create, invite, live play, closing and reopening a tab, My games).

## v0.3 — M3: Two worlds, one economy (hot-seat full loop) and sim v1

- **Full match** at `/mana/?mode=match`: hot-seat 1v1 across both worlds. Each player's turn is income → Overworld → Hell, and one demon phase runs after every player turn (`A D B D`). A phase banner shows whose turn and which world; **Peek** (`P`) looks at the other world without acting there. Pass-the-device screen between players.
- **Economy:** the treasury lives in the Overworld; mana harvested in Hell (and gate-overrun bursts) is banked into it as it's earned. Each side starts with a Hall, a Builder, a small force and 10 mana.
- **Buildings** (raised by Builders, finished over owner turns, attackable): Barracks, Aerie, **Granary** (+2 Hell Food per turn), **Rift Stone** (on a rift site, +2 mana per turn) and **Rift Anchor** (upgrade a Rift Stone: opens a second Hellgate and +5 unit cap while it stands; destroy it and the gate closes). Buildings train one unit per turn.
- **Hell for two:** both players share one Hell, each with their own gate(s) and colours. Wardens can strike enemy units.
- **Sim v1:** `npm run sim -- --mode match --bots greedy,rush --games 40` plays bot-vs-bot matches and reports seat win rates, draws, game length, mana earned and a **snowball index** (how often the mid-game mana leader wins). Bots: `greedy`, `rush`, `turtle`. About 0.6 s per match; `costField` now rasterises blockers once per search (5× faster).
- Tests: 60 unit tests (economy, Rift Anchor gates, Granary Food, banking, PvP in Hell, match flow, sim determinism) and 14 Playwright tests (a full click-through turn and peeking).

**Simulator findings** (30 matches per pairing, 60-round cap):

| Seat 1 vs seat 2 | Seat 1 wins | Seat 2 wins | Draws | Rounds | Snowball |
| ---------------- | ----------- | ----------- | ----- | ------ | -------- |
| greedy vs greedy | 17          | 5           | 8     | 52     | 0.83     |
| rush vs greedy   | 10          | 10          | 10    | 52     | 0.69     |
| greedy vs rush   | 22          | 2           | 6     | 50     | 0.88     |
| turtle vs greedy | 16          | 7           | 7     | 52     | 0.81     |
| greedy vs turtle | 18          | 7           | 5     | 51     | 0.87     |

- **Seat 1 has a big edge** (moving first in both worlds). Candidates for M8: a mana or Food bonus for seat 2, or `simultaneous` mode.
- **It snowballs**: the mid-game mana leader wins 80–90% of decided games. The backpressure (Heat, Sin) isn't strong enough against a bigger economy yet.
- Matches run long (~50 rounds) and a fifth end in draws at the cap; armies grow large. Unit costs and income need tightening.
- The `simultaneous` turn structure is not built yet; moved to M8 with the balance work.

## v0.2 — M2: Overworld toy (hot-seat skirmish)

- Menu at `/mana/` with two modes: the Hell sandbox (`?mode=hell`) and the Overworld skirmish (`?mode=skirmish`).
- Engine (`packages/engine/src/overworld/`): continuous space with no grid the player sees. Units are circles; terrain is polygons (water and cliffs block ground units, forests cost double, fliers ignore all of it). The map is _River Crossing_, point-symmetric with three fords.
- Movement: Dijkstra on a hidden 20-unit nav grid with precomputed clearance, then string-pulled into a few straight segments and priced exactly. Friendly units can be passed through but not stopped on; enemies block. The client draws the reachable area as a smooth outline (marching squares).
- Combat: move, then attack once; deterministic damage from attack type vs armor; Polytopia-style retaliation at ×0.5 if the target survives and has you in range. Keywords: **Dash** (attack, then keep moving), **Escape** (fresh half move after attacking), **Fortify** (held still last turn → takes ⅔ damage), **Stiff** (never strikes back), **Splash** (half damage to enemies near the target).
- Generic roster for both sides: Sovereign, Footman, Archer, Rider, Gryphon, Catapult. Kill the enemy Sovereign to win.
- Client: reach outline and dashed attack ring on selection, path preview with cost, damage/retaliation/kill preview on enemy hover, enemy threat zones (`T`), a "pass the device" screen between turns, log, game-over dialog, and keyboard shortcuts.
- Tests: 12 new engine tests (pathfinding around the river, forest cost, damage table, keywords, turn flow, the win condition) and 3 Playwright tests (menu, click-to-move, hand-off and victory).

## v0.1 — M1: Hell toy (single player) and sim v0

- Engine: the full solo Hell ruleset in `packages/engine/src/hell/`. It covers seeded point-symmetric maps (gate, lairs, shallow/middling/deep wells), Food, Delvers and Wardens, demons (sense, territorial hunting, catch: corrupt on a well or devour), Heat and Bloodied, Sin and Larvae, Husks, gate Seal and overrun bursts, and telegraphed wanderers. Every number is in `tuning.ts`.
- Pure demon intent planning, shared by the engine (with hidden RNG) and the client preview (ties shown as "?").
- Client: the Hell sandbox at `/mana/?seed=…`. It has live intent arrows and reach outlines, a faint orange second-phase zone, 🔴/🟠 danger badges, move previews that update demon intent as you hover, last-turn trails and catch markers, an event log, spawn buttons, keyboard shortcuts, a 15-turn score and a best score.
- Bots (`@mana/ai`): `random`, `greedy` and `bold`. Simulator CLI: `npm run sim -- --bot greedy --games 300 --tuning file.json`.
- Tests: 36 unit tests (including a seed and command-log replay determinism test) and 9 Playwright tests.

**Simulator findings that shaped M1** (300 games each, greedy bot):

- With residents hunting anywhere, they followed units to the gate and camped it. 11 of 16 spawned units were devoured, and overrun bursts (45) outweighed harvest (15). Adding territorial hunting (`huntRange: 5`) cut that to about 1 devoured, a harvest of about 23, and rare overruns.
- Open for the fun check: cautious and bold bots now score about the same (25 vs 24), so going deep doesn't pay yet. Larvae kill about 4 units a game, more than demons do.

## v0.0 — M0: Skeleton on the web

- npm workspaces monorepo: `@mana/engine`, `@mana/shared`, `@mana/ai`, `@mana/sim`, `@mana/client`, `@mana/server`.
- Engine: axial hex math and a seeded PRNG (sfc32), with unit tests. ESLint keeps `Math.random`, `Date.now` and DOM globals out of the engine.
- Client: Vite + PixiJS placeholder Hell hex field, with drag to pan, wheel or pinch to zoom, and a server/socket status HUD.
- Server: Fastify serving the built client under `/mana/`, `GET /mana/api/health`, and a zod-validated WebSocket at `/mana/ws` (hello and ping).
- Playwright smoke tests against the built app on the real server. GitHub Actions CI runs typecheck, lint, format check, unit tests, build and Playwright.
- Deploy: nginx location block, plus systemd user units for dev and prod.
