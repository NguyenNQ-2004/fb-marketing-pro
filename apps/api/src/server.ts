import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { getDatabase, disconnectDatabase } from '@fb-marketing-pro/database';
import { parseConfig } from './config/env.ts';
import { createApp, log } from './app.ts';
const envPath = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envPath)) loadEnvFile(envPath);
const config = parseConfig(process.env), db = getDatabase();
await db.$connect();
const app = await createApp(db, config);
const server = app.listen(config.API_PORT, config.API_HOST, () => log({ event: 'api_started' }));
server.requestTimeout = 30000; server.headersTimeout = 10000;
let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  const timer = setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 10000); timer.unref();
  server.close(async () => { await disconnectDatabase(); clearTimeout(timer); process.exit(0); });
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
server.on('error', async () => { log({ event: 'api_start_failed' }); await disconnectDatabase(); process.exit(1); });
