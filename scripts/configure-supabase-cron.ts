import { createDatabaseClient } from '../packages/database/src/client.ts';
const project = process.argv.slice(2).find(value => value !== '--');
if (process.env.ALLOW_SUPABASE_CRON_SETUP !== 'true' || !project)
  throw new Error('Explicit ALLOW_SUPABASE_CRON_SETUP=true and canonical project URL are required.');
const url = new URL(project);
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url.origin) || url.href !== url.origin + '/')
  throw new Error('Expected canonical Supabase project URL.');
let database: URL;
try { database = new URL(process.env.DATABASE_URL ?? ''); }
catch { throw new Error('Invalid DATABASE_URL (value omitted).'); }
const ref = url.hostname.split('.')[0];
if (!database.hostname.endsWith('.supabase.com') && database.hostname !== `db.${ref}.supabase.co`)
  throw new Error('Supabase database target required.');
if (database.username !== `postgres.${ref}` && database.hostname !== `db.${ref}.supabase.co`)
  throw new Error('Database and Edge Function project references must match.');
if (!['require', 'verify-ca', 'verify-full'].includes(database.searchParams.get('sslmode') ?? '')) throw new Error('TLS database connection required.');
const secret = process.env.WORKER_CRON_SECRET;
if (!secret || secret.length < 43) throw new Error('WORKER_CRON_SECRET is missing or too short.');
const db = createDatabaseClient(database.href, 1);
let stage = 'extensions';
try {
  // Intentionally separate from Prisma migrations: these are managed Supabase
  // extensions and must be enabled explicitly by the project owner first.
  const extensions = await db.$queryRaw<{ extname: string }[]>`SELECT extname FROM pg_extension WHERE extname IN ('pg_cron', 'pg_net', 'supabase_vault')`;
  if (extensions.length !== 3) throw new Error('Enable pg_cron, pg_net and Vault in this Supabase project first.');
  const command = `SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fb_worker_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-worker-secret',
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fb_worker_key')),
    body := '{}'::jsonb, timeout_milliseconds := 75000);`;
  await db.$transaction(async tx => {
    stage = 'transaction-lock';
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(731461, 2)::text`;
    for (const [name, value] of [['fb_worker_url', `${url.origin}/functions/v1/fb-worker`], ['fb_worker_key', secret]]) {
      stage = 'vault-' + name;
      const existing = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vault.secrets WHERE name = ${name}`;
      if (existing[0]) await tx.$queryRaw`SELECT vault.update_secret(${existing[0].id}::uuid, ${value})::text`;
      else await tx.$queryRaw`SELECT vault.create_secret(${value}, ${name}, 'FB POST PRO scheduled worker')`;
    }
    stage = 'schedule';
    await tx.$queryRaw`SELECT cron.schedule('fb-post-pro-worker', '* * * * *', ${command})`;
  });
  process.stdout.write('Configured fb-post-pro-worker Cron once per minute. Secrets remain in Vault.\n');
} catch (error) {
  // SQL errors may echo bind parameters. Never print them for this operation.
  const code = (error as { code?: string; meta?: { code?: string } }).meta?.code ?? (error as { code?: string }).code ?? 'UNKNOWN';
  const details = JSON.stringify((error as { meta?: unknown }).meta ?? {});
  const category = /certificate|self.signed|CERT_/i.test(details) ? 'TLS_CERTIFICATE' : /password authentication failed/i.test(details) ? 'DATABASE_AUTH' : /timed out|timeout/i.test(details) ? 'TIMEOUT' : 'DATABASE_OPERATION';
  throw new Error(`Cron setup failed at ${stage}, code ${/^[A-Z0-9_]+$/.test(code) ? code : 'UNKNOWN'}, category ${category}; values omitted.`);
} finally { await db.$disconnect(); }
