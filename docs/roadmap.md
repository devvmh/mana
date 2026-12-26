# Mana — Roadmap

Each milestone ends in something you can **open in a browser and play or poke**, at `https://medusa.devinhoward.ca/mana/`. Following Koster, we build **toys first** and then add goals. The novel, riskiest piece (Hell and its demons) comes first so we can find out early whether it's fun. The **headless simulator** grows alongside the game from M1 on, so balance questions get data, not guesses.

Every milestone also gets: engine tests, at least one Playwright test of its demo, CI green, a short entry in `CHANGELOG.md`, and a tagged release (`v0.N`).

---

### M0 — Skeleton on the web

- Monorepo scaffold (engine, shared, ai, sim, client, server), TypeScript, ESLint, Prettier, Vitest.
- Playwright smoke tests: the page loads under `/mana/`, the canvas renders with no console errors, pan and zoom work.
- GitHub Actions CI running typecheck, lint, unit tests, build, and Playwright.
- After the M0 prototype is merged: branch protection on `main`. From then on every change is a PR that CI must pass.
- Vite and Fastify dev servers running under `/mana/`. nginx location block added.
- A Pixi canvas that draws a hex grid and a few circles, with pan and zoom.
- **Demo:** the URL loads and shows a pannable hex field. CI badge is green.

### M1 — Hell toy (single player) and sim v0

- Hex map with a gate, wells (shallow/middling/deep), and 2 Lairs. A fixed Food ration per turn.
- Spawn Delvers and Wardens with Food, and move them. Harvest produces mana each turn.
- Demons: sense, target, move, catch (corrupted into a Husk if on a well, otherwise devoured). Live **intent arrows**, plus 🔴/🟠/⚪ per-unit danger badges.
- Heat (per hex), Bloodied units, Sin on wells → Larvae.
- Wanderers with a one-phase rift-crack telegraph. Gate Seal and overrun (mana burst and the gate closes; no Overworld demon yet).
- A seeded "sandbox" page with an RNG seed in the URL, for reproducible scenarios.
- **Sim v0:** Hell-only, with `random-legal` and `greedy` bots. Reports harvest, losses, Husks, Larvae, and overruns per tuning file.
- **Demo:** "How much mana can you collect in 15 rounds before the demons eat you?" A solo high-score toy. **Fun check #1:** is poking the demons interesting on its own?

### M2 — Overworld toy (hot-seat skirmish)

- Continuous-space map with terrain polygons (open, forest, water; cliffs later dropped). Units as circles.
- Selection, move ring, attack ring, path preview with legality, damage and retaliation preview, and the enemy threat overlay.
- Move-then-act, deterministic combat table with Polytopia-style retaliation, air units ignore terrain.
- The first unit keywords: Dash, Escape, Fortify, Stiff, Splash.
- One generic roster (Sovereign, infantry, archer, flier) for both sides. _(Built as Sovereign, Footman, Archer, Rider, Gryphon and Catapult.)_
- **Demo:** a hot-seat 1v1 on one device. Kill the enemy Sovereign to win. **Fun check #2:** is positioning circles against rings interesting?

### M3 — Two worlds, one economy (hot-seat full loop) and sim v1

- The full turn structure, `A D B D`: income → Overworld → Hell, then a demon phase after every player turn. `simultaneous` mode as an engine flag. _(Deferred to M8: the sim shows a big seat-1 edge, and simultaneous mode is one candidate fix.)_
- Hell is shared between both players, with a gate each. Hell combat between players.
- Mana from Hell pays for Overworld units. Buildings (builder, construction over turns, training), including Granaries (+Food).
- Rift Stones (+mana) and Rift Anchors (a second Hellgate at the linked rift site).
- "Pass the device" screen between turns.
- **Sim v1:** full games with greedy bots. Win rate by seat, game length, **snowball index**. Comparison of `A D B D` vs `simultaneous`. _(Built with greedy, rush and turtle bots; findings in CHANGELOG v0.3.)_
- **Demo:** a complete hot-seat 1v1 match, start to victory, with the mirror generic faction, plus a sim report. **Fun check #3:** do the two layers pull on each other, and is the backpressure working?

### M4 — Online 1v1

- Server-authoritative play: guest identities, create/join with invite links, WebSocket command flow, SQLite persistence, snapshots and replays.
- Reconnect and async play. "Your turn" indicator in a "My games" list.
- `viewFor` redaction (the RNG seed is never sent).
- Systemd unit. Option to switch nginx from Vite to the production Node server.
- **Demo:** two people on two devices play a match over hours, closing and reopening tabs.

### M5 — First two factions: Skyhold Concord vs Cinder Throne

- A data-driven faction system. Each faction has its own Sovereign, roster, buildings, keywords, and a Hell twist.
- Faction, unit, map, and tuning data use versioned JSON schemas (zod), and the built-in factions are loaded the same way a mod would be. This is the groundwork for M12.
- Concord: strong air, Light-footed Delvers. Cinder: burn zones, imps, Hellsworn, the Offering lure.
- Lobby faction pick.
- Sim: a matchup win-rate table, and a first tuning sweep.
- **Demo:** an asymmetric online match. Air superiority vs demon manipulation.

### M6 — Tidecourt and water

- Naval-only and amphibious movement. Water-heavy maps.
- Tidecourt roster, Heal and Convert keywords, the Cleansing Hell twist.
- _Done (v0.8):_ production at https://mana.devinhoward.ca, on code.devinhoward.ca. See tech-design §8.2.
- **First "prod" deploy:** the production build (a single Node server) on its own domain, with backups. Medusa's `/mana/` stays as the dev and preview environment.
- **Demo:** Tidecourt vs either faction on a river-delta map.
- _As built (v0.6):_ Carry (Mist Skiff) is deferred. **Bridges** were added: every building faction can span water; they're fragile, and units on a falling bridge drown. The prod deploy waits for an explicit go-ahead.

### M7 — Thornwild (no buildings)

- Mobile Elder trainers, with the training premium and radius. Forage (Food) and the Rite (second Gate-Shade).
- The Wandering Gate (Gate-Shade) in Hell, including reforming after an overrun.
- **Demo:** all four factions playable in 1v1. The sim matchup table covers every pairing.
- **As built:** Hide (Thornwild in forests) is deferred. Rift sites are claimed by standing on them, and a claim lasts until an enemy stomps it. Alongside it: all mana now comes from Hell (no Overworld income), and Tidecourt's Temple and Harbor must be built on water.

### M8 — AI opponent and sim-driven balance

- Heuristic bots with tunable weights. Overworld: focus fire, retreat when outnumbered, contest Rift Stones, raid Granaries and Anchors. Hell: harvest while keeping out of 🔴, bail on 🟠, manage Sin.
- Self-play tournaments and weight tuning in the sim. Easy and Normal difficulties.
- Play vs AI both offline (in the client) and online (on the server).
- A balance pass across all four factions, from sim data. (Deferred until the current feature set is done.)
- **Faction bots, two per faction.** A flavour bot that plays idiomatically and an optimal bot tuned purely to win:
  - Skyhold: flavour focuses on defence and fortifications.
  - Cinder: flavour is aggressive, attacking very early with as many units as it can.
  - Tidecourt: flavour dominates the water, with opportunistic strikes outward.
  - Thornwild: flavour dominates the forests, with opportunistic strikes outward.
  - Each optimal bot maximises its chance of winning.
  - Flavour bots must not be stupid: playing them should feel idiomatic, not easy. If they reach parity with the optimal bots, collapse to just the four flavour bots.
  - **As built:** eight bots (`sky-flavour`, `sky-optimal`, `cin-…`, `tide-…`, `thorn-…`), all settings of the one greedy bot: unit preferences, build order, where the army waits (`hold`: dug in round the Sovereign so it fortifies; `water`; `forest`), strike reach, how far ahead before marching early, and the round it stops waiting. Optimal settings came from a sweep (2,176 + 1,024 games against the normal bot). In an 8-bot round robin (336 games), every optimal bot beat its own flavour bot overall: Skyhold 43% to 30%, Cinder 39% to 33%, Tidecourt 33% to 26%, Thornwild 58% to 49%. So the flavour bots aren't at parity yet, and all eight stay. Camping the water outright (Tidecourt) and an all-in Thrall rush (Cinder) both lost badly in the sweep, so those flavours are toned down.
- From M3's sim: fix the seat-1 advantage (seat-2 bonus or the `simultaneous` turn structure, built here and compared in the sim), weaken snowballing, and shorten matches.
- **Demo:** a solo match against the AI with any faction, plus the published balance report.

### M9 — Demons rise (Overworld demons) ✅

- Overworld demon units: huge, hostile to everyone, killable, return to their starting position in Hell when killed.
- Gate overrun now also summons a demon into the Overworld.
- Cinder Throne endgame power: **Pact of Embers** (pull a demon up, control it for 3 turns, then it goes rogue).
- **Demo:** a late game where a gate falls and a demon storms the Overworld. A Cinder player turns one loose on their opponent.

### M10 — Juice and onboarding

- Sprite art pass, animations, sound, the demon "gaze" visual, Heat and Sin effects.
- ~~A tutorial scenario for each layer. "Demon tutor" overlay explaining targeting decisions.~~ Done: Hell and Overworld tutorials; demon gaze lines and the demon tutor.
- Replay viewer (including sim games).
- **Demo:** a new player learns the game without being told the rules.

### M11 — Teams and 4 players

- 3–4 player free-for-all and 2v2. **Demons go once a round, after all players** (`A B C D → demons`), with the first seat rotating each round. 1v1 keeps `A D B D`. Shared or separate Hell variants. 4-gate Hell maps.
- Retune per-phase Hell numbers (Heat decay, gate pressure, wanderer odds) for one demon phase a round. Sim the seat order for fairness.
- Team victory rules.
- **Demo:** a 2v2 online match.

### M12 — Modding

- **Data mods (no code):** a mod is a folder or zip of JSON: new units, factions, buildings, keywords combined from the existing set, maps (Overworld polygons and Hell hex layouts), and tuning overrides. Validated against the published schemas, with readable error messages.
- **Mod loader:** load mods in the lobby for hot-seat and vs-AI games. Online games record each mod's content hash in the game config, so every client and the server run identical rules, and replays stay reproducible.
- **Map editor:** in-browser editing for both layers (draws terrain polygons, places Rift Stones, wells, demon starts, gates and rift sites), exporting a map mod.
- **Sim support:** `npm run sim -- --mod ./mods/my-faction` to balance-test a mod before sharing it.
- **Mod docs:** a modding guide plus an example mod in the repo, and a Playwright test that loads it.
- **Later — scripted mods:** new abilities and demon behaviours in sandboxed scripts (e.g. a restricted JS sandbox or WASM), limited to deterministic engine hooks with no I/O. Only after the data mod format has proven itself.
- **Demo:** a community-style mod (a fifth faction or a new Hell map) loaded in the lobby and played online.

### Long-term / backlog

- ~~**Improve latency and resilient socket connectivity** for online play.~~ Done: heartbeat and dead-link detection, jittered backoff, instant retry on online or wake, queued moves, server sweep.
- **Parking lot: end-of-turn reminders.** Before you end your turn (To Hell, or End turn in Hell), list the powers you could still use, with a "Use" jump to each unit and a "don't remind me" setting. Only the ones that would actually do something right now:
  - Overworld: **Forage** (an Elder in a forest that hasn't acted); **Heal** (a healer with a hurt friend in reach); **Convert** (a Siren next to a wounded enemy); **Set fire** (a Pyromancer that hasn't attacked, with an enemy within range plus a little); **Rite** (the Elder Mother on a held rift site, no Rite yet); **Pact of Embers** (Cinder, when it's ready); **Board or unload** (a carrier with a rider next to a landing spot); idle **Builders** and buildings with nothing queued while you have the mana; units that can still attack something in reach.
  - Hell: **Offering** (a Warden next to a hex where Heat would draw a demon off a Delver); **Cleanse** (Tidecourt, a Husk next to one of your units); an unmoved **Gate-Shade** (Thornwild); spare Food with an open gate space; a Delver standing in a red hex.
  - Cheap to build on the bots' own checks (`canForage`, `healTargets`, `convertTargets`, `canScorch`, `planRite`, `canPact`).
- **Repel or banish demons:** very expensive, faction-specific abilities that push a demon away or remove it for a round.
- Overworld fog of war (with the Hide keyword). Move–act–move split movement.
- More demon types. Hell rule variants (a shrinking Hell, demons that hunt Bloodied units).
- More maps. Ranked or Elo. A mod browser or sharing site.
- Turn notifications (email, push). Mobile layout polish.
- Search-based AI (MCTS) once the rules are stable.

---

## Fun checkpoints

After **M1**, **M2**, and **M3**, we stop and playtest before building further. If a toy isn't interesting, we change its rules (demon behaviour, catch rules, ranges, Sin) _before_ stacking more on it. Those decisions get recorded back into `game-design.md`.
