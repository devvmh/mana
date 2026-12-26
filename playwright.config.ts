import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 8790);
const baseURL = `http://127.0.0.1:${port}/mana/`;

/**
 * End-to-end tests run against the *built* client served by the real Fastify server under
 * /mana/, the same shape as production behind nginx. Run `npm run build` first (or `npm run e2e`).
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Headless CI machines have no GPU; let WebGL fall back to SwiftShader.
        launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
      },
    },
  ],
  webServer: {
    command: 'node apps/server/src/main.ts',
    url: `${baseURL}api/health`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(port), BASE_PATH: '/mana/', MANA_DB: ':memory:', MANA_AI_DELAY: '20' },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
