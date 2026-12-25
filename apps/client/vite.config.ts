import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const base = `/${(process.env.BASE_PATH ?? '/mana/').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
const apiTarget = `http://127.0.0.1:${process.env.SERVER_PORT ?? 8787}`;
const allowedHosts = (process.env.VITE_ALLOWED_HOSTS ?? 'medusa.devinhoward.ca')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  base,
  build: {
    outDir: fileURLToPath(new URL('../server/public', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.CLIENT_PORT ?? 5173),
    strictPort: true,
    allowedHosts,
    proxy: {
      [`${base}api`]: { target: apiTarget },
      [`${base}ws`]: { target: apiTarget, ws: true },
    },
  },
});
