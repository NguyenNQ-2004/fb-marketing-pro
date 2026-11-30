import { PrismaPg } from '@prisma/adapter-pg';
import process from 'node:process';
import { PrismaClient } from './generated/client.ts';
import { SUPABASE_ROOT_CA } from './supabaseRootCa.ts';

if (typeof window !== 'undefined' && typeof window.document !== 'undefined') throw new Error('Database package is server-only');

export function createDatabaseClient(connectionString: string, maxConnections = 5) {
  if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 5) throw new Error('Invalid database pool size');
  const target = new URL(connectionString);
  const supabase = target.hostname.endsWith('.pooler.supabase.com') || /^db\.[a-z0-9]{20}\.supabase\.co$/.test(target.hostname);
  if (supabase) {
    // pg's sslmode query handling overrides an explicit ssl object. Remove only
    // SSL options for this known provider, then enforce CA AND hostname checks.
    if (!['require', 'verify-ca', 'verify-full'].includes(target.searchParams.get('sslmode') ?? '')) throw new Error('Supabase database requires TLS');
    for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) target.searchParams.delete(name);
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: supabase ? target.href : connectionString,
    ...(supabase ? { ssl: { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true, servername: target.hostname } } : {}),
    max: maxConnections, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 }) });
}

const cache = globalThis as typeof globalThis & { fbDatabase?: PrismaClient };
export function getDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return cache.fbDatabase ??= createDatabaseClient(process.env.DATABASE_URL, Number(process.env.DATABASE_POOL_MAX ?? 5));
}
export async function disconnectDatabase() {
  await cache.fbDatabase?.$disconnect();
  delete cache.fbDatabase;
}
