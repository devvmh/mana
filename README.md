# Mana

A turn-based fantasy strategy game for the browser. Four elemental factions fight in a continuous-space Overworld. After every turn, each player also plays a short, dangerous hex game in **Hell**, harvesting the mana they spend above while avoiding the huge demons that wander there.

- [Game design](docs/game-design.md)
- [Tech design](docs/tech-design.md)
- [Roadmap](docs/roadmap.md)
- [Modding factions](docs/modding.md)
- [Changelog](CHANGELOG.md)

Status: **M7**: four factions (Skyhold Concord, Cinder Throne, Tidecourt and the building-less Thornwild), water (ships, amphibious units, bridges) and two maps, online 1v1 (invite a friend), a hot-seat full match across both worlds, the Hell sandbox (solo) and an Overworld-only skirmish. Play at https://medusa.devinhoward.ca/mana/.

## Development

Requires Node 24+.

```sh
npm install
npm run dev        # Vite on 127.0.0.1:5173 and the game server on 127.0.0.1:8787
```

Open http://127.0.0.1:5173/mana/. To reach it through nginx, see [`deploy/nginx/mana.conf`](deploy/nginx/mana.conf) and [`deploy/systemd/mana-dev.service`](deploy/systemd/mana-dev.service).

| Command                       | What it does                                                 |
| ----------------------------- | ------------------------------------------------------------ |
| `npm run typecheck`           | TypeScript across every package                              |
| `npm run lint` / `format`     | ESLint / Prettier                                            |
| `npm test`                    | Vitest unit tests                                            |
| `npm run e2e`                 | Build, then run the Playwright tests against the real server |
| `npm run check`               | Everything CI runs                                           |
| `npm run build && npm start`  | Production-style single server on :8787                      |
| `npm run sim -- --bot greedy` | Headless Hell simulator (`--help` for options)               |

First time running Playwright: `npx playwright install chromium`.

## Layout

```
packages/engine   pure, deterministic rules (no DOM, no clock, seeded RNG)
packages/shared   wire protocol and zod schemas
packages/ai       bots (from M1)
packages/sim      headless simulator (from M1)
apps/client       Vite + PixiJS
apps/server       Fastify: static client, REST, WebSocket
e2e/              Playwright tests
deploy/           nginx and systemd: dev on medusa, production (deploy/code) on code.devinhoward.ca
```
