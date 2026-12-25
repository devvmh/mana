# Changelog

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
