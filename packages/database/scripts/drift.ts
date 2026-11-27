import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertLocalDatabase, loadRootEnv } from '../src/environment.ts';
loadRootEnv();
assertLocalDatabase(process.env.DATABASE_URL, 'dev');
const result = spawnSync('node', [fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url)),
  'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)), env: process.env, stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
