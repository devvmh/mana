# Changelog

## v0.0 — M0: Skeleton on the web

- npm workspaces monorepo: `@mana/engine`, `@mana/shared`, `@mana/ai`, `@mana/sim`, `@mana/client`, `@mana/server`.
- Engine: axial hex math and a seeded PRNG (sfc32), with unit tests. ESLint keeps `Math.random`, `Date.now` and DOM globals out of the engine.
- Client: Vite + PixiJS placeholder Hell hex field, with drag to pan, wheel or pinch to zoom, and a server/socket status HUD.
- Server: Fastify serving the built client under `/mana/`, `GET /mana/api/health`, and a zod-validated WebSocket at `/mana/ws` (hello and ping).
- Playwright smoke tests against the built app on the real server. GitHub Actions CI runs typecheck, lint, format check, unit tests, build and Playwright.
- Deploy: nginx location block, plus systemd user units for dev and prod.
