import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.ts';

if (typeof window !== 'undefined') throw new Error('Database package is server-only');

export function createDatabaseClient(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 5, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 }) });
}

const cache = globalThis as typeof globalThis & { fbDatabase?: PrismaClient };
export function getDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return cache.fbDatabase ??= createDatabaseClient(process.env.DATABASE_URL);
}
export async function disconnectDatabase() {
  await cache.fbDatabase?.$disconnect();
  delete cache.fbDatabase;
}
