import { Buffer } from 'node:buffer';
import process from 'node:process';

// Read platform secrets only on the server. Do not derive them from request
// headers/Origin and never publish them to Vite's environment.
export function configureEdgeEnvironment(kind: 'api' | 'worker') {
  for (const name of ['DATABASE_URL', 'APP_ORIGIN', 'JWT_SECRET', 'CREDENTIAL_ENCRYPTION_KEY', 'WORKER_CRON_SECRET']) {
    if (!Deno.env.get(name)) throw new Error(`Missing Edge Function secret: ${name} (value omitted)`);
  }
  let db: URL;
  try { db = new URL(Deno.env.get('DATABASE_URL')!); }
  catch { throw new Error('Invalid DATABASE_URL (value omitted)'); }
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || !['require', 'verify-ca', 'verify-full'].includes(db.searchParams.get('sslmode') ?? ''))
    throw new Error('Edge database connection requires PostgreSQL with TLS');
  const key = Buffer.from(Deno.env.get('CREDENTIAL_ENCRYPTION_KEY')!, 'base64');
  if (key.length !== 32) throw new Error('CREDENTIAL_ENCRYPTION_KEY must encode 32 random bytes');
  if (Deno.env.get('WORKER_CRON_SECRET')!.length < 43) throw new Error('WORKER_CRON_SECRET requires at least 43 random characters');
  process.env.NODE_ENV = 'production';
  process.env.COOKIE_SECURE = 'true';
  process.env.DATABASE_POOL_MAX = '2';
  process.env.MEDIA_STORAGE_PROVIDER = 'supabase';
  process.env.MEDIA_MAX_BYTES ??= '16777216';
  if (Number(process.env.MEDIA_MAX_BYTES) > 16777216) throw new Error('Edge upload limit is 16 MiB per file');
  // Conservative per-client throttling: never trust a caller-supplied XFF chain.
  // With no trusted IP proxy contract, requests share a bucket per edge peer.
  process.env.TRUST_PROXY_HOPS = '0';
  if (kind === 'api' && process.env.EMAIL_PROVIDER !== 'resend') throw new Error('Edge API requires EMAIL_PROVIDER=resend and configured HTTP mail credentials');
}
