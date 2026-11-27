import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform(v => v === 'true');
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  FREE_ACCESS: flag.default(false),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default('127.0.0.1'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(2).default(0),
  DATABASE_URL: z.string().url().refine(v => /^postgres(ql)?:/.test(v)),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  JWT_SECRET: z.string().min(43).max(512),
  JWT_ISSUER: z.string().min(1).max(200).default('fb-post-pro-api'),
  JWT_AUDIENCE: z.string().min(1).max(200).default('fb-post-pro-web'),
  ACCESS_TOKEN_TTL: z.coerce.number().int().min(30).max(900).default(900),
  REFRESH_TOKEN_TTL: z.coerce.number().int().min(300).max(2592000).default(2592000),
  CHALLENGE_TTL: z.coerce.number().int().min(60).max(86400).default(900),
  COOKIE_SECURE: flag.default(false),
  EMAIL_PROVIDER: z.enum(['capture', 'smtp', 'resend', 'unconfigured']).default('capture'),
  RESEND_API_KEY: z.string().min(1).optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_SECURE: flag.default(true),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  EMAIL_FROM: z.preprocess(v => v === '' ? undefined : v, z.email().optional()),
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
  AUTH_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(900000),
});
export type Config = z.infer<typeof schema>;
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error(`Invalid API configuration: ${[...new Set(result.error.issues.map(i => i.path[0]))].join(', ')} (values omitted)`);
  const config = result.data;
  if (env.MEDIA_MAX_BYTES && (!Number.isSafeInteger(Number(env.MEDIA_MAX_BYTES)) || Number(env.MEDIA_MAX_BYTES) < 1 || Number(env.MEDIA_MAX_BYTES) > 1073741824))
    throw new Error('MEDIA_MAX_BYTES must be an integer between 1 and 1073741824');
  const origin = new URL(config.APP_ORIGIN);
  if (origin.origin !== config.APP_ORIGIN || !['http:', 'https:'].includes(origin.protocol) || /CHANGE_ME|REPLACE_WITH|example|placeholder/i.test(config.JWT_SECRET) || new Set(config.JWT_SECRET).size < 16)
    throw new Error('Invalid canonical APP_ORIGIN or insufficient JWT_SECRET entropy');
  if (config.EMAIL_PROVIDER === 'smtp' && (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD || !config.EMAIL_FROM))
    throw new Error('SMTP provider requires host, authenticated credentials and sender');
  if (config.EMAIL_PROVIDER === 'resend' && (!config.RESEND_API_KEY || !config.EMAIL_FROM))
    throw new Error('Resend requires an API key and verified sender');
  if (config.NODE_ENV === 'production' && (!config.COOKIE_SECURE || origin.protocol !== 'https:' || config.EMAIL_PROVIDER === 'capture' || config.EMAIL_PROVIDER === 'smtp' && !config.SMTP_SECURE))
    throw new Error('Production requires HTTPS origin, Secure cookie and authenticated email delivery');
  return config;
}
