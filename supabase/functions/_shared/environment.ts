import { Buffer } from 'node:buffer';

// Read platform secrets only on the server. Do not derive them from request
// headers/Origin and never publish them to Vite's environment.
export function configureEdgeEnvironment(kind: 'api' | 'worker') {
  const env = Deno.env.toObject();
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
  // Hosted Edge environment is read-only. Validate uploaded configuration;
  // never assign process.env / Deno.env at function boot.
  if (env.NODE_ENV !== 'production' || env.COOKIE_SECURE !== 'true' || env.MEDIA_STORAGE_PROVIDER !== 'supabase' || env.DATABASE_POOL_MAX !== '2')
    throw new Error('Edge requires production, Secure cookies, Supabase Storage and database pool size 2');
  if (!Number.isSafeInteger(Number(env.MEDIA_MAX_BYTES)) || Number(env.MEDIA_MAX_BYTES) < 1 || Number(env.MEDIA_MAX_BYTES) > 16777216) throw new Error('Edge upload limit must be between 1 byte and 16 MiB');
  // Conservative per-client throttling: never trust a caller-supplied XFF chain.
  // With no trusted IP proxy contract, requests share a bucket per edge peer.
  if (env.TRUST_PROXY_HOPS !== '0') throw new Error('Edge requires an explicit untrusted proxy configuration');
  if (kind === 'api' && !['resend', 'unconfigured'].includes(env.EMAIL_PROVIDER ?? '')) throw new Error('Edge API requires configured Resend or explicit unconfigured email mode');
  return env;
}
