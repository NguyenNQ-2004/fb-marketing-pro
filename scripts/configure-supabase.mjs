import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [project, web] = process.argv.slice(2).filter(value => value !== '--');
if (!project) throw new Error('Usage: bun run setup:supabase https://PROJECT.supabase.co [https://YOUR-WEB.vercel.app]');
const origin = new URL(project);
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(origin.origin) || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash)
  throw new Error('Supply the canonical Supabase project URL only.');
if (web) {
  const url = new URL(web);
  if (url.origin !== web || url.protocol !== 'https:') throw new Error('Supply the canonical HTTPS frontend origin without a trailing slash.');
}
const root = new URL('../', import.meta.url);
const configFile = new URL('vercel.json', root);
const template = JSON.parse(readFileSync(new URL('infrastructure/vercel.example.json', root), 'utf8'));
const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : template;
const api = config.rewrites?.find(rule => rule.source === '/api/:path*');
if (!api) throw new Error('Existing Vercel config has no /api rewrite. Existing file preserved.');
api.destination = `${origin.origin}/functions/v1/fb-api/api/:path*`;
writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
const secretsFile = new URL('.env.supabase', root);
if (!existsSync(secretsFile)) {
  // No password/private key is accepted on the command line or printed.
  const lines = [
    '# Private. Edit placeholders locally; never commit or paste this file into chat.',
    'DATABASE_URL=REPLACE_WITH_SUPABASE_POSTGRES_URI_WITH_SSLMODE_REQUIRE',
    `APP_ORIGIN=${web ?? 'REPLACE_WITH_HTTPS_VERCEL_ORIGIN'}`,
    `JWT_SECRET=${randomBytes(48).toString('base64url')}`,
    `CREDENTIAL_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
    `WORKER_CRON_SECRET=${randomBytes(48).toString('base64url')}`,
    'NODE_ENV=production', 'COOKIE_SECURE=true', 'DATABASE_POOL_MAX=2', 'TRUST_PROXY_HOPS=0', 'EMAIL_PROVIDER=resend',
    'RESEND_API_KEY=REPLACE_WITH_RESEND_KEY', 'EMAIL_FROM=REPLACE_WITH_VERIFIED_SENDER_EMAIL',
    'MEDIA_BUCKET=fb-post-media', 'MEDIA_STORAGE_PROVIDER=supabase',
    'MEDIA_MAX_BYTES=16777216', 'PAYMENT_PROVIDER=unconfigured',
    'ALLOW_MANUAL_PAYMENT_CONFIRMATION=false', 'ALLOW_ADMIN_SUBSCRIPTION_GRANTS=false',
    '# Optional official Meta integration; configure before enabling Page publishing.',
    '# META_APP_ID=', '# META_APP_SECRET=', '# META_GRAPH_VERSION=',
    `# META_REDIRECT_URI=${web ?? 'https://YOUR-WEB.vercel.app'}/api/accounts/oauth/callback`,
    '# EXTENSION_ORIGINS=chrome-extension://YOUR_EXTENSION_ID',
  ];
  writeFileSync(secretsFile, lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('Created private .env.supabase with random keys. Fill only the remaining placeholders locally.\n');
} else process.stdout.write('Preserved existing .env.supabase and its keys.\n');
process.stdout.write(`Configured Vercel /api proxy for ${origin.origin}. No cloud operations performed.\n`);
