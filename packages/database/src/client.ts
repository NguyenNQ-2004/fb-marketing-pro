import { PrismaPg } from '@prisma/adapter-pg';
import process from 'node:process';
import { PrismaClient } from './generated/client.ts';

if (typeof window !== 'undefined' && typeof window.document !== 'undefined') throw new Error('Database package is server-only');

export function createDatabaseClient(connectionString: string, maxConnections = 5) {
  if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 5) throw new Error('Invalid database pool size');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: maxConnections, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 }) });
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
