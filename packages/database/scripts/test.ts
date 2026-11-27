import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertTestDatabase, loadRootEnv } from '../src/environment.ts';
loadRootEnv();
// Guard before any client is imported or migration command is invoked.
const url = assertTestDatabase(process.env.TEST_DATABASE_URL);
const cwd = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test' };
const cli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));
for (const args of [[cli, 'migrate', 'deploy'], ['--experimental-strip-types', '--test', 'tests/database.test.ts']]) {
  const result = spawnSync('node', args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
