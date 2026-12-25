# Mana RTS — Roadmap

Each milestone ends in something you can **open in a browser and play or poke**, at `https://medusa.devinhoward.ca/mana-rts/`. Following Koster, we build **toys first** and then add goals. The novel, riskiest piece (Hell and its demons) comes first so we can find out early whether it's fun.

Every milestone also gets: engine tests, CI green, a short entry in `CHANGELOG.md`, and a tagged release (`v0.N`).

---

### M0 — Skeleton on the web
- Monorepo scaffold (engine, shared, client, server), TypeScript, ESLint, Prettier, Vitest, CI.
- Vite and Fastify dev servers running under `/mana-rts/`. nginx location block added.
- A Pixi canvas that draws a hex grid and a few circles, with pan and zoom.
- **Demo:** the URL loads and shows a pannable hex field. CI badge is green.

### M1 — Hell toy (single player, no opponent)
- Hex map with a gate, wells (shallow/middling/deep), and 2 Lairs.
- Spawn Delvers and move them. Harvest produces mana each round.
- Demons: sense, target, move, feed (devour and corrupt into Husks). Live **intent arrows**, plus 🔴/🟠/⚪ per-unit danger badges.
- Wanderers with a one-round rift-crack telegraph.
- A seeded "sandbox" page with an RNG seed in the URL, for reproducible scenarios.
- **Demo:** "How much mana can you collect in 15 rounds before the demons eat you?" A solo high-score toy. **Fun check #1:** is poking the demons interesting on its own?

### M2 — Overworld toy (hot-seat skirmish)
- Continuous-space map with terrain polygons (open, forest, cliff, water). Units as circles.
- Selection, move ring, attack ring, path preview with legality, damage preview, and the enemy threat overlay.
- Move-then-act, deterministic combat table, air units ignore terrain.
- One generic roster (Sovereign, infantry, archer, flier) for both sides.
- **Demo:** a hot-seat 1v1 on one device. Kill the enemy Sovereign to win. **Fun check #2:** is positioning circles against rings interesting?

### M3 — Two worlds, one economy (hot-seat full loop)
- The full round structure: income → Overworld → Hell, per player, then the Demon phase.
- Hell is shared between both players, with a gate each. Wardens and Hell combat. Clamor on hexes. Bloodied units.
- Mana from Hell pays for Overworld units. Buildings (builder, construction over turns, training).
- Rift Stones: control rules, +Hell cap, +mana.
- "Pass the device" screen between turns.
- **Demo:** a complete hot-seat 1v1 match, start to victory, with the mirror generic faction. **Fun check #3:** do the two layers pull on each other?

### M4 — Online 1v1
- Server-authoritative play: guest identities, create/join with invite links, WebSocket command flow, SQLite persistence, snapshots and replays.
- Reconnect and async play. "Your turn" indicator in a "My games" list.
- `viewFor` redaction (the RNG seed is never sent).
- Systemd unit. Option to switch nginx from Vite to the production Node server.
- **Demo:** two people on two devices play a match over hours, closing and reopening tabs.

### M5 — First two factions: Skyhold Concord vs Cinder Throne
- A data-driven faction system. Each faction has its own Sovereign, roster, buildings, and a Hell twist.
- Concord: strong air, Light-footed Delvers. Cinder: burn zones, imps, Hellsworn, the Offering lure.
- Lobby faction pick.
- **Demo:** an asymmetric online match. Air superiority vs demon manipulation.

### M6 — Tidecourt and water
- Naval-only and amphibious movement. Water-heavy maps.
- Tidecourt roster, healers, the Cleansing Hell twist.
- **Demo:** Tidecourt vs either faction on a river-delta map.

### M7 — Thornwild (no buildings)
- Mobile Elder trainers, with the training premium and radius.
- The Wandering Gate (Gate-Shade) in Hell, including reform-after-devour.
- **Demo:** all four factions playable in 1v1.

### M8 — AI opponent
- A heuristic AI in the engine package. Overworld: focus fire, retreat when outnumbered, contest Rift Stones. Hell: harvest while keeping out of 🔴, bail on 🟠.
- Easy and Normal difficulties. Play vs AI both offline (in the client) and online (on the server).
- **Demo:** a solo match against the AI with any faction.

### M9 — Juice and onboarding
- Sprite art pass, animations, sound, the demon "gaze" visual, Clamor effects.
- A tutorial scenario for each layer. "Demon tutor" overlay explaining targeting decisions.
- Replay viewer.
- **Demo:** a new player learns the game without being told the rules.

### M10 — Teams and 4 players
- 3–4 player free-for-all and 2v2. Shared or separate Hell variants. 4-gate Hell maps.
- Turn order and the demon phase extended. Team victory rules.
- **Demo:** a 2v2 online match.

### Later / backlog
- Overworld fog of war. Move–act–move split movement.
- Ways to banish or repel demons. More demon types.
- Map editor. More maps. Ranked or Elo.
- Turn notifications (email, push). Mobile layout polish.

---

## Fun checkpoints
After **M1**, **M2**, and **M3**, we stop and playtest before building further. If a toy isn't interesting, we change its rules (demon behaviour, catch rules, ranges) *before* stacking more on it. Those decisions get recorded back into `game-design.md`.
