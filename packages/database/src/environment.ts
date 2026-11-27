import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';

export function loadRootEnv() {
  const file = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (existsSync(file)) loadEnvFile(file);
}

export function assertLocalDatabase(url: string | undefined, kind: 'dev' | 'test') {
  if (!url) throw new Error(`${kind === 'test' ? 'TEST_DATABASE_URL' : 'DATABASE_URL'} is required`);
  const parsed = parseDatabaseUrl(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
      parsed.pathname !== `/fb_post_pro_${kind}` || parsed.search || parsed.hash ||
      process.env.NODE_ENV === 'production') {
    throw new Error(`Refusing operation: expected a local fb_post_pro_${kind} database without URL options, outside production`);
  }
  return url;
}

export function assertTestDatabase(testUrl: string | undefined, devUrl = process.env.DATABASE_URL) {
  const safe = assertLocalDatabase(testUrl, 'test');
  if (devUrl) {
    const dev = parseDatabaseUrl(devUrl), test = parseDatabaseUrl(safe);
    if (dev.hostname === test.hostname && (dev.port || '5432') === (test.port || '5432') && dev.pathname === test.pathname)
      throw new Error('Test database must be different from DATABASE_URL');
  }
  return safe;
}

function parseDatabaseUrl(value: string) {
  try { return new URL(value); }
  catch { throw new Error('Invalid database URL (value omitted to protect credentials)'); }
}
