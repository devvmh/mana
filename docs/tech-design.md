# Mana — Tech Design

## 1. Goals and constraints

- **Self-hosted web app.** It runs as one Node process behind nginx at a subpath (e.g. `https://medusa.devinhoward.ca/mana/`), the same pattern as `/tuxeclaw/`.
- **Turn-based multiplayer.** 1v1 first, then up to 4 players or teams. Hot-seat and online (sync and async).
- **Server-authoritative.** Clients propose commands and the server validates and applies them. No trust in clients.
- **One rules engine.** The same TypeScript runs on the server (authoritative) and in the browser (previews: rings, paths, damage, demon intent).
- **Cheap to run.** No external services. SQLite on disk.
- **Public GitHub repo**, managed with the `gh` CLI. After the first prototype is merged, all changes go through PRs, and CI must pass before merging.

## 2. Stack

| Concern                        | Choice                                                                 | Why                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Language                       | **TypeScript** (strict) everywhere                                     | Shared engine between client and server                                                |
| Runtime                        | **Node 24**                                                            | Already installed. Has built-in `node:sqlite` and native TS type-stripping for scripts |
| Repo layout                    | **npm workspaces** monorepo                                            | No extra tooling                                                                       |
| Client build                   | **Vite**                                                               | Fast dev server, simple `base` config for the subpath                                  |
| Rendering                      | **PixiJS v8** (WebGL, Canvas fallback)                                 | Scene graph, hit-testing, and room to grow into sprites and effects ("juice")          |
| UI chrome (lobby, HUD, panels) | **Preact** + plain CSS                                                 | Tiny. Keeps DOM UI out of the canvas                                                   |
| Server                         | **Fastify** + `@fastify/websocket`                                     | Lightweight, serves the static client, REST and WS                                     |
| Persistence                    | **SQLite** via `node:sqlite` (fallback: `better-sqlite3`)              | Single file, zero ops                                                                  |
| Validation                     | **zod** for wire messages                                              | Untrusted client input                                                                 |
| Tests                          | **Vitest** (engine, server). **Playwright** browser tests from day one | Unit tests for rules. End-to-end tests for what players actually see                   |
| Lint and format                | ESLint + Prettier                                                      |                                                                                        |
| CI                             | GitHub Actions: typecheck, lint, unit tests, build, Playwright         | Required check on PRs to `main`                                                        |

## 3. Repository layout

```
mana/
├─ packages/
│  ├─ engine/          # pure game rules: no DOM, no I/O, no Date.now(), no Math.random()
│  │  ├─ src/
│  │  │  ├─ state.ts         # GameState types
│  │  │  ├─ commands.ts      # Command union and validation
│  │  │  ├─ apply.ts         # applyCommand(state, cmd) → { state, events }
│  │  │  ├─ rng.ts           # seeded PRNG (sfc32 / mulberry32), state stored in GameState
│  │  │  ├─ overworld/       # geometry, pathfinding, combat, buildings
│  │  │  ├─ hell/            # hex math, wells, heat, sin, gates, demon AI
│  │  │  ├─ factions/        # data: unit/building/faction definitions (pure data)
│  │  │  └─ view.ts          # viewFor(state, playerId): redacts hidden info
│  │  └─ test/
│  ├─ shared/          # wire protocol types + zod schemas (client ↔ server)
│  ├─ ai/              # bots (random-legal, greedy, heuristic) used by sims, offline play and server AI
│  └─ sim/             # headless batch simulator CLI (worker_threads), metrics, tuning sweeps
├─ apps/
│  ├─ client/          # Vite + PixiJS + Preact
│  │  └─ src/{render/overworld, render/hell, ui, net, input}
│  └─ server/          # Fastify: static files, REST, WebSocket, SQLite
│     └─ src/{http, ws, games, db, auth}
├─ deploy/
│  ├─ nginx/mana.conf        # location-block snippets
│  └─ systemd/{mana-dev,mana}.service
├─ docs/  (game-design.md, tech-design.md, roadmap.md)
└─ .github/workflows/ci.yml
```

## 4. Engine architecture

### 4.1 State as data, rules as a reducer

```ts
type GameState = {
  version: number;            // increments on every applied command
  rngState: [number, number, number, number]; // server-only; stripped from views
  round: number;
  activePlayer: PlayerId;
  phase: 'income' | 'overworld' | 'hell' | 'demons' | 'ended';
  config: { turnStructure: 'sequential-ADBD' | 'simultaneous'; tuning: Tuning };
  players: Record<PlayerId, PlayerState>;    // mana, food, faction, team, sovereignId…
  overworld: { map: OverworldMapRef; units: Record<UnitId, OwUnit>; buildings: …; riftStones: … };
  hell: { map: HellMapRef; units: Record<UnitId, HellUnit>; gates: Gate[]; demons: Demon[]; heat: Record<HexKey, number>; sin: Record<HexKey, number>; wandererOdds: number };
};

function applyCommand(s: GameState, playerId: PlayerId, cmd: Command): Result<{ state: GameState; events: GameEvent[] }, RuleError>;
```

- **Pure and deterministic.** The only randomness is the seeded RNG stored in state, so replaying the command log from the initial state reproduces the game exactly. That gives us replays, bug reports, and regression tests.
- **Commands** are player intent: `OwMove{unitId, path}`, `OwAttack`, `OwBuild`, `OwTrain`, `HellSpawn`, `HellMove`, `HellAttack`, `EndPhase`, and so on. The engine re-validates every command, including recomputing path legality and length.
- **Events** describe what happened (`UnitMoved`, `DamageDealt`, `UnitDevoured`, `UnitCorrupted`, `ManaCollected`…). Clients animate from events, not from diffing state, which gives feedback for free.
- **System steps** (income, demon phase) run inside `EndPhase`. Nothing happens off the clock.
- **Data-driven balance.** All units, buildings, factions, and tuning constants (Heat amounts, Sin threshold, Food ration, demon sense radius, wanderer odds…) live in `factions/*.ts` and `tuning.ts` as plain objects.

### 4.2 Overworld geometry (continuous space)

- World units are floats. Units are circles `{x, y, r}`. Terrain is polygons tagged `water | forest | cliff | lava`.
- **Pathfinding (as built in M2):** a hidden nav grid (20 world units per cell) with exact clearance precomputed per map, so one field serves every unit radius. Dijkstra from the unit out to its budget gives the cost field; a path is traced back, string-pulled into a few straight segments with line-of-sight checks, then priced exactly along the polyline (forest ×2). The same cost field yields the reach outline via marching squares. Costs must be float64: float32 storage made the stale-entry check skip nodes. Naval units (M6) will invert the walkable set (water only). The original plan (a visibility graph over inflated polygons) stays an option if grid paths look too boxy.
- **Bodies:** enemies block passage on the same layer (ground or air); friends may be passed through but not stopped on. Fliers only avoid other fliers at rest.
- **Legality:** path length ≤ move. The swept circle doesn't intersect blocking terrain or enemy units, and the endpoint doesn't overlap any unit.
- **Range checks:** edge-to-edge distance (`dist − rA − rB ≤ range`), so big units aren't penalised.
- **Floating-point determinism:** only the server's result is authoritative. The client preview uses the same code, and a mismatch is cosmetic at worst. Values are rounded to 0.01 when stored, to keep logs stable.
- **Spatial index:** a simple uniform grid bucket for broad-phase queries, which is invisible to players. Unit counts are small (<200), so this is mostly future-proofing.

### 4.3 Hell (hex)

- Axial coordinates `(q, r)` with key `"q,r"`. Pointy-top hexes. Standard neighbours, distance, line, and BFS ranges.
- **Demon AI** is a pure function `planDemon(state, demon) → { target, path, reach, tie: boolean }`.
  - Used by the **engine** during the demon phase, with the RNG.
  - Used by the **client** for the live intent preview, _without_ the RNG (ties are flagged with "?"). The client never has the seed, so it can't predict hidden randomness.
- Heat and Sin are sparse maps: hex → number. Bloodied is a per-unit counter.
- The demon phase runs after every player turn (`A D B D`) or once per round in `simultaneous` mode, selected by `config.turnStructure`.

### 4.4 Hidden information

`viewFor(state, playerId)` produces what a player may see: `rngState` is stripped, and fog of war (later) filters Overworld units outside vision. The server _only_ sends views, never raw state. The seam exists from day one even though the MVP has perfect information.

## 5. Server

### 5.1 Responsibilities

- Serve the built client (static files) under `BASE_PATH`.
- REST: create game, join game, list my games, fetch a game view, fetch a replay.
- WebSocket: live command submission and event broadcast.
- Persist games and command logs. Enforce turn order.

### 5.2 Identity (lightweight)

- On first visit the client creates a **guest identity**: a display name plus a random secret token, stored in localStorage. The server stores a hash of the token.
- Games are joined through an **invite link** (`/mana/g/<gameId>?seat=<code>`).
- Real accounts and OAuth are out of scope until needed.

### 5.3 Data model (SQLite)

```sql
players(id TEXT PK, name TEXT, token_hash TEXT, created_at INT)
games(id TEXT PK, created_at INT, status TEXT, config JSON, seed TEXT, current_version INT)
seats(game_id TEXT, seat INT, player_id TEXT NULL, faction TEXT, team INT, invite_code TEXT, PRIMARY KEY(game_id, seat))
commands(game_id TEXT, version INT, player_id TEXT, command JSON, created_at INT, PRIMARY KEY(game_id, version))
snapshots(game_id TEXT, version INT, state JSON, PRIMARY KEY(game_id, version))   -- every round, for fast load
```

- Loading a game means taking the latest snapshot and replaying the commands after it.
- Applying a command happens in one transaction: insert the command, bump `current_version`, and maybe write a snapshot.

### 5.4 Wire protocol (WebSocket, JSON, zod-validated)

```
C→S  { t:'hello', token }
C→S  { t:'sub', gameId }
C→S  { t:'cmd', gameId, expectedVersion, cmd }
S→C  { t:'view', gameId, version, view }                     // on subscribe / resync
S→C  { t:'events', gameId, fromVersion, toVersion, events, view? }
S→C  { t:'reject', gameId, reason, version }
```

- **Optimistic concurrency:** a command whose `expectedVersion` is stale is rejected and the client resyncs. Turn-based play makes conflicts rare.
- **Reconnect:** the client re-subscribes and the server sends the current view.
- **Async play:** the same flow. Players can close the tab and come back. Turn notifications (email, push) are a later addition.
- **As built (M4):** the server sends a `view` on subscribe, reconnect and join, and an `update` (new view, the command, its events, and who sent it) to every subscriber after each accepted command. The client checks commands locally against its view for instant feedback, sends them with `expectedVersion`, and applies its own moves optimistically. End of turn waits for the server, because the demon phase uses the hidden RNG. A rejected command gets a `reject` plus a fresh `view`.
- REST: `POST /api/players`, `GET`/`PUT /api/me`, `GET`/`POST /api/games`, `POST /api/games/:id/join`, `GET /api/games/:id` (view + summary), `GET /api/games/:id/replay` (seed and command log, once the game has ended). Auth is `Authorization: Bearer <guest token>`.
- Live games are cached in memory. Snapshots are written at every end of turn (and every 50 commands); loading takes the latest snapshot and replays the commands after it.

### 5.5 Hot-seat mode

Runs the engine entirely client-side with no server game. This is useful for the early milestones and for quick local play. It uses the same engine and commands. A "pass the device" screen hides the board between players.

## 6. Client

- **Two Pixi scenes**, Overworld and Hell, with a phase banner and a quick-peek toggle. Each has its own camera (pan and zoom, pinch on touch).
- **Render from state, animate from events.** The state store keeps the latest view, and an event queue plays animations before the store settles to the new view.
- **Preview layer:** engine functions called on hover (path plus legality, threat rings, damage preview, demon intent recompute). These are pure functions on the local view and need no network.
- **Input:** mouse and touch. Click to select, hover or drag to preview, click to commit, Esc to cancel. Keyboard shortcuts for End Phase, Next Unit, and the Hell/Overworld toggle.
- **Placeholder art:** vector shapes and faction colours, with simple glyph icons. Assets go in `apps/client/public/assets/` and are loaded relative to `import.meta.env.BASE_URL`.

## 7. Configuration and the subpath

- `BASE_PATH` env var (default `/mana/`). The server mounts static files, `/api`, and `/ws` under it.
- Vite `base: process.env.BASE_PATH ?? '/mana/'`. All asset URLs are relative to `BASE_URL`. No absolute `/assets/…`.
- `PORT` (default `8787`), `MANA_DB` (default `<repo>/data/mana.sqlite`; `:memory:` for tests and Playwright).

## 8. Environments and deployment

### 8.1 Dev, phase 1 (what we start with): Vite dev server behind nginx

- `npm run dev` runs the Vite dev server on `:5173` (with `--base /mana/`) and the Fastify server on `:8787`. Vite proxies `/mana/api` and `/mana/ws` to Fastify.
- nginx proxies the public subpath to Vite, and needs WebSocket upgrade for both HMR and the game socket:

```nginx
# inside the existing server { } block for medusa.devinhoward.ca
location = /mana { return 301 /mana/; }
location /mana/ {
    proxy_pass http://127.0.0.1:5173;          # dev: Vite.  prod: 8787 (Fastify)
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;                     # long-lived game sockets
}
```

- Vite also needs `server.allowedHosts` (default `medusa.devinhoward.ca`, overridable with `VITE_ALLOWED_HOSTS`). The HMR socket defaults to the page's own host, port and base path, so it works through the proxy with no extra config.
- The canonical, tested config is `deploy/nginx/mana.conf`, and `deploy/systemd/mana-dev.service` keeps the dev servers running.

### 8.2 Production: https://mana.devinhoward.ca on code.devinhoward.ca

- A single Node 24 process (Fastify on `127.0.0.1:8787`) serves the built client, the API and the game socket at `BASE_PATH=/`. It runs as the unprivileged `mana` system user under `mana.service`, with systemd sandboxing.
- **Layout on code:** `/srv/mana/app` (the release) and `/srv/mana/node` (Node 24; Debian ships 20) belong to the deploy user, so deploys need no root. `/srv/mana/data/mana.sqlite` and `/srv/mana/backups` belong to `mana`.
- **nginx:** code's `:443` is an SNI router (stream.d) that passes medusa's names through the WireGuard tunnel and sends the rest to `127.0.0.1:8443` with PROXY protocol. The Mana site listens there, with a webroot Let's Encrypt certificate like code's other sites.
- **Backups:** `mana-backup.timer` runs `sqlite3 .backup` nightly and keeps 14 days.
- **Setup, once:** `deploy/code/deploy.sh --setup`, then on code `sudo bash ~/mana-deploy/setup.sh`.
- **Deploy:** `deploy/code/deploy.sh` on medusa. It builds the client for `/`, makes a production-only install, rsyncs it with Node to code, and writes `RELEASE` (commit, branch, time). `mana-restart.path` sees the change and restarts the server.
- Medusa's `/mana/` stays the dev and preview environment.

## 9. Headless simulation (balance and AI)

Simulation is a first-class use of the engine, not something bolted on. The engine is pure, deterministic, and DOM-free, so a game is just a loop of `bot.chooseCommand(view) → applyCommand`.

### 9.1 Packages

- `packages/ai`: bots implementing `Bot { chooseCommands(view, playerId): Command[] }`. Tiers:
  - `random-legal`: for fuzzing and determinism tests.
  - `greedy`: one-ply heuristics (harvest the best safe well, attack the best trade).
  - `heuristic(weights)`: a weighted scoring of candidate actions. The weights are a plain object so they can be tuned.
- `packages/sim`: a CLI and a library:
  ```
  npm run sim -- --factions concord,cinder --bots heuristic,heuristic \
                 --games 5000 --seed 1 --tuning tuning/experiment-07.json --workers 8
  ```
  - Runs games across `worker_threads` (one engine per worker, no shared state).
  - Outputs JSONL per game (seed, winner, rounds, per-round stats) plus a summary table.

### 9.2 Metrics

- Win rate by faction matchup and by seat (first-move advantage).
- Game length distribution. Stalemates (round cap hit).
- **Snowball index:** P(win | ahead in cumulative mana at round 10), along with lead-change counts.
- Hell health: harvest per turn, units lost to demons vs combat, Husks created, Larvae hatched, overruns, wanderer encounters.
- Ability usage, e.g. how often Offering or Pact of Embers is used, and how often it wins the game.

### 9.3 Uses

- **Tuning sweeps:** a grid or random search over `tuning.ts` values, e.g. "Sin threshold 8–16 × demon sense 3–5", reported as a table of metrics.
- **AI development:** self-play tournaments between bot versions (Elo). Tuning heuristic weights by evolutionary search or CMA-ES against the current best bot.
- **Rule variants:** turn structure (`sequential-ADBD` vs `simultaneous`) is a config flag, so the open design questions get data.
- **Replays:** every sim game is just (seed, config, command log), so any surprising game can be opened in the browser replay viewer.

### 9.4 Performance

- The hot path is the engine, so for the sim it mutates state in place. `applyCommand` has an `inPlace` mode, and clients and the server clone first. Avoid per-command `structuredClone` in sims.
- Overworld pathfinding is the costly part. The visibility graph is precomputed per map and size class, and cached across games on the same map.
- **Targets (to verify at M1 and M3):** Hell-only games in the thousands per second per core. Full games with heuristic bots in roughly 10–50 ms each, so tens of thousands per minute on a multi-core box.
- **Measured at M1 (single core, 15-turn solo Hell games):** about 300 games/s with the random bot and about 65 games/s with the greedy bot. The greedy bot clones state to evaluate each candidate move. That's below target but fine for sweeps of a few hundred games. Next steps if needed: spatial indexes instead of scanning `Object.values`, cheaper danger evaluation, and `worker_threads`.
- **Measured at M3 (single core, full matches, greedy vs greedy, ~50 rounds):** about 0.6 s per match, far off the 10–50 ms target. The Overworld bot runs a Dijkstra cost field per unit per turn; rasterising blockers once per search made it 5× faster. Further steps: reuse one cost field per unit per turn, cap the search to the unit's budget, shorter matches after balance, and `worker_threads`.
- **Caveat:** balance conclusions are only as good as the bots. Sims tell us about degenerate strategies and gross imbalances. Human playtests answer "is it fun".

## 10. Quality strategy

- **Engine unit tests:** hex math, geometry, path legality, combat table, demon targeting (golden scenarios: "given this map, the demon goes here").
- **Determinism test:** play N random legal commands with seed S, record the log, replay it, and assert the final state is identical. (This uses the `random-legal` bot from §9.)
- **Property tests (light):** no unit overlap after any move, mana never negative, a unit never acts twice in a phase.
- **Scenario fixtures:** small JSON states for tricky cases (ties, a wanderer entry, corrupt vs devour, gate overrun, a well hatching a Larva). The same fixtures load into a dev "sandbox" page for visual debugging.
- **Playwright (from M0):** a small suite against the built app, served by the real Fastify server under `BASE_PATH=/mana/`, so subpath bugs are caught. Tests stay few and fast:
  - M0: the page loads under the subpath, the canvas renders, and there are no console errors. Pan and zoom work.
  - Each later milestone adds one or two happy-path tests for its demo (e.g. spawn a Delver and end the turn, a demon moves; move a unit and attack; two browser contexts play an online turn).
  - **Test hooks:** the client always exposes `window.__mana` (it only holds what the client already has, so there's nothing to hide). It includes the current view, a `dispatch(cmd)` helper and an "animations idle" promise. M0 exposes `ready`, `camera()` and connection `status`. Tests can then assert on game state and click on known world coordinates, without pixel-matching the canvas. Screenshots are only kept as artifacts on failure.
  - A seeded game is set up through a URL parameter (`?seed=…&scenario=…`) for reproducible runs.
- **CI** (`.github/workflows/ci.yml`): on every push and PR, run typecheck, lint, Vitest, build, then Playwright (Chromium only, browsers cached). Upload the Playwright report on failure.
- **Branch protection** (turned on once the M0 prototype is merged): no direct pushes to `main`, PRs need the CI check to pass.

## 11. Security notes

- All client input is zod-validated, then rule-validated by the engine.
- Tokens are random 32 bytes, stored only as SHA-256 on the server.
- Rate-limit WS messages per connection. Cap game creation per identity.
- No secrets in the repo. Config comes from env vars, with `.env` gitignored.

## 12. Decisions deferred

- **Modding (roadmap M12):** game content is data validated by versioned schemas, so data mods come almost for free. Scripted mods need a deterministic sandbox, which is deferred.
- Stronger AI: the heuristic bots come first (§9). Revisit MCTS or search-based bots once the rules settle.
- Fog of war in the Overworld (the `viewFor` seam is ready).
- Sprite art pipeline, sound.
- Turn notifications (email, web push).
