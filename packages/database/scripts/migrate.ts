import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertLocalDatabase, loadRootEnv } from '../src/environment.ts';
loadRootEnv();
assertLocalDatabase(process.env.DATABASE_URL, 'dev');
const action = process.argv[2];
const devArgs = process.argv.slice(3).filter(arg => arg !== '--');
if (action === 'dev') {
  for (let i = 0; i < devArgs.length; i++) {
    const arg = devArgs[i];
    if (['--create-only', '--help', '-h'].includes(arg)) continue;
    if (arg === '--name' || arg === '-n') {
      if (!/^[a-zA-Z0-9_-]+$/.test(devArgs[++i] ?? '')) throw new Error('Migration name must contain letters, numbers, underscores or hyphens');
    } else if (!/^--name=[a-zA-Z0-9_-]+$/.test(arg)) {
      throw new Error('Only --name, --create-only and --help are allowed; datasource/config overrides are blocked');
    }
  }
}
const commands: Record<string, string[]> = {
  dev: ['migrate', 'dev', ...devArgs],
  deploy: ['migrate', 'deploy'], status: ['migrate', 'status'], studio: ['studio'],
};
if (!commands[action]) throw new Error('Expected dev, deploy, status or studio');
const result = spawnSync('node', [fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url)), ...commands[action]], {
  cwd: fileURLToPath(new URL('../', import.meta.url)), env: process.env, stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
