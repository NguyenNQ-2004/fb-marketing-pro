import { loadEnvFile } from 'node:process';
import { writeFileSync } from 'node:fs';

loadEnvFile(new URL('../.env.supabase', import.meta.url));
const required = ['DATABASE_URL', 'APP_ORIGIN', 'JWT_SECRET', 'CREDENTIAL_ENCRYPTION_KEY', 'WORKER_CRON_SECRET', ...(process.env.EMAIL_PROVIDER === 'resend' ? ['RESEND_API_KEY', 'EMAIL_FROM'] : [])];
for (const key of required) {
  const value = process.env[key];
  if (!value || /REPLACE_WITH|YOUR[-_]|placeholder/i.test(value)) throw new Error(`Fill ${key} in private .env.supabase first (value omitted).`);
}
const origin = new URL(process.env.APP_ORIGIN);
if (origin.origin !== process.env.APP_ORIGIN || origin.protocol !== 'https:') throw new Error('APP_ORIGIN must be a canonical HTTPS origin.');
let database;
try { database = new URL(process.env.DATABASE_URL); }
catch { throw new Error('Invalid DATABASE_URL (value omitted).'); }
if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hash || !['require', 'verify-ca', 'verify-full'].includes(database.searchParams.get('sslmode') ?? ''))
  throw new Error('DATABASE_URL requires PostgreSQL, percent-encoded password and TLS.');
if (process.env.JWT_SECRET.length < 43 || new Set(process.env.JWT_SECRET).size < 16 || process.env.WORKER_CRON_SECRET.length < 43)
  throw new Error('Use generated random JWT/Cron secrets.');
if (Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY, 'base64').length !== 32) throw new Error('Encryption key must encode 32 random bytes.');
if (!['resend', 'unconfigured'].includes(process.env.EMAIL_PROVIDER) || process.env.NODE_ENV !== 'production' || process.env.COOKIE_SECURE !== 'true')
  throw new Error('Hosted configuration requires production, Secure cookies and explicit email mode.');
const allowed = [...required, 'FREE_ACCESS', 'NODE_ENV', 'COOKIE_SECURE', 'DATABASE_POOL_MAX', 'TRUST_PROXY_HOPS', 'EMAIL_PROVIDER', 'MEDIA_STORAGE_PROVIDER', 'MEDIA_MAX_BYTES', 'MEDIA_BUCKET',
  'EXTENSION_ORIGINS', 'META_APP_ID', 'META_APP_SECRET', 'META_GRAPH_VERSION', 'META_REDIRECT_URI', 'PAYMENT_PROVIDER',
  'ALLOW_MANUAL_PAYMENT_CONFIRMATION', 'ALLOW_ADMIN_SUBSCRIPTION_GRANTS'];
const lines = allowed.filter(key => process.env[key]).map(key => {
  const value = process.env[key];
  if (/[\r\n\0]/.test(value) || /REPLACE_WITH|YOUR[-_]/i.test(value)) throw new Error(`Invalid ${key} (value omitted).`);
  return `${key}=${JSON.stringify(value)}`;
});
writeFileSync(new URL('../.env.supabase.upload', import.meta.url), lines.join('\n') + '\n', { mode: 0o600 });
process.stdout.write('Prepared private .env.supabase.upload. Secret values omitted. No cloud operation performed.\n');
