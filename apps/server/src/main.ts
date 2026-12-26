import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const app = await buildApp({
  basePath: config.basePath,
  publicDir: config.publicDir,
  dbPath: config.dbPath,
  aiDelay: config.aiDelay,
  logger: true,
});

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
app.log.info(`Mana server on http://${config.host}:${config.port}${config.basePath}`);
