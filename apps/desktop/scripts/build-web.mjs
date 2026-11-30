import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const webDir = path.resolve(desktopDir, '../web');
const outDir = path.resolve(desktopDir, 'web-dist');

const viteBin = path.resolve(webDir, 'node_modules/vite/bin/vite.js');
const result = spawnSync(
  process.execPath,
  [viteBin, 'build', '--outDir', outDir, '--emptyOutDir'],
  {
    cwd: webDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DESKTOP_MODE: 'true',
      VITE_DEMO_MODE: 'false',
    },
  }
);

if (result.error) throw result.error;
process.exit(result.status ?? 1);
