import express, { type ErrorRequestHandler, type Request } from 'express';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import helmet from 'helmet';
import { rateLimit, type Store } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@fb-marketing-pro/database';
import type { Config } from './config/env.ts';
import { ApiError, unauthenticated } from './lib/errors.ts';
import { dummyPasswordHash } from './lib/password.ts';
import { AuthService } from './modules/auth/service.ts';
import { createEmailService, type EmailService } from './modules/auth/email.ts';
import { requireAuth, requireAdmin } from './middleware/auth.ts';
import { publicUser } from './modules/users/projection.ts';
import { schemas, validate } from './modules/auth/validation.ts';
import { coreRoutes, publicCoreRoutes } from './modules/core/routes.ts';
import { extensionRoutes } from './modules/extension/routes.ts';

export type LogEvent = { event: string; requestId?: string; method?: string; route?: string; status?: number; durationMs?: number; errorName?: string; errorCode?: string; errorFrames?: string[] };
export type Logger = (event: LogEvent) => void;
export const log: Logger = event => console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...event }));
export function refreshCookieName(config: Config) { return config.COOKIE_SECURE ? '__Secure-fb_refresh' : 'fb_refresh'; }
function readCookie(req: Request, name: string) {
  const matches = (req.headers.cookie ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${name}=`));
  if (matches.length !== 1) return undefined;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}
export async function createApp(db: PrismaClient, config: Config, email: EmailService = createEmailService(config), logger: Logger = log,
  options: { rateLimitStore?: (namespace: string) => Store; functionName?: string } = {}) {
  await dummyPasswordHash();
  const app = express(), auth = new AuthService(db, config, email);
  app.disable('x-powered-by'); app.set('trust proxy', config.TRUST_PROXY_HOPS || (options.functionName ? 1 : false));
  if (options.functionName) app.use((req, res, next) => {
    const prefixes = [`/functions/v1/${options.functionName}`, `/${options.functionName}`];
    const prefix = prefixes.find(p => req.url === p || req.url.startsWith(p + '/') || req.url.startsWith(p + '?'));
    if (!prefix) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }); return; }
    req.url = req.url.slice(prefix.length) || '/';
    next();
  });
  app.use((req, res, next) => {
    req.requestId = randomUUID(); res.setHeader('X-Request-ID', req.requestId);
    res.setHeader('Cache-Control', 'no-store');
    const start = Date.now();
    res.on('finish', () => logger({ event: 'http_request', requestId: req.requestId, method: req.method,
      route: req.route?.path ?? 'unmatched', status: res.statusCode, durationMs: Date.now() - start }));
    next();
  });
  app.use(helmet({ referrerPolicy: { policy: 'no-referrer' } }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const deviceRoute = req.path.startsWith('/api/extension/');
    const allowedExtension = deviceRoute && (process.env.EXTENSION_ORIGINS ?? '').split(',').includes(origin ?? '');
    if (origin && origin !== config.APP_ORIGIN && !allowedExtension) throw new ApiError(403, 'ORIGIN_DENIED', 'Origin is not allowed.');
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', allowedExtension ? origin! : config.APP_ORIGIN); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.vary('Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-CSRF-Protection');
      res.status(204).end(); return;
    }
    const webhook = req.path === '/api/payments/webhook';
    const upload = req.path === '/api/media/upload' && req.is('multipart/form-data');
    if (!webhook && !['GET', 'HEAD'].includes(req.method) &&
      (!(origin === config.APP_ORIGIN || allowedExtension || deviceRoute && !origin) || req.headers['x-csrf-protection'] !== '1' || !(req.is('application/json') || upload)))
      throw new ApiError(403, 'CSRF_REJECTED', 'A trusted Origin, JSON body and X-CSRF-Protection: 1 are required.');
    next();
  });
  const authJson = express.json({ limit: '16kb', strict: true });
  const appJson = express.json({ limit: '512kb', strict: true, verify: (req, _res, buffer) => { if (req.url === '/api/payments/webhook') (req as any).rawBody = Buffer.from(buffer); } });
  // Consume each request once. Edge's Node stream adapter does not reliably
  // report finished streams to a second body-parser instance.
  app.use((req, res, next) => (req.path === '/api/auth' || req.path.startsWith('/api/auth/') ? authJson : appJson)(req, res, next));
  const cookieOptions = { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'strict' as const, path: '/api/auth' };
  const clearCookie = (res: express.Response) => res.clearCookie(refreshCookieName(config), cookieOptions);
  const limiter = (namespace: string, max = config.AUTH_RATE_LIMIT, skip?: (req: Request) => boolean) => rateLimit({ windowMs: config.AUTH_RATE_WINDOW_MS, limit: max, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(skip ? { skip } : {}),
    ...(options.rateLimitStore ? { store: options.rateLimitStore(namespace) } : {}),
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again later.')) });
  const refreshLimiter = limiter('refresh', Math.max(config.AUTH_RATE_LIMIT, 120), req => !readCookie(req, refreshCookieName(config)));
  const protectedRoute = requireAuth(db, config);
  app.get('/api/health', (_req, res) => res.json({ data: { status: 'ok' } }));
  app.get('/api/ready', async (_req, res) => {
    try { await db.$queryRaw`SELECT 1`; } catch { throw new ApiError(503, 'NOT_READY', 'Service is not ready.'); }
    res.json({ data: { status: 'ready' } });
  });
  app.post('/api/auth/register', limiter('register'), async (req, res) => res.status(201).json({ data: await auth.register(validate(schemas.register, req.body)) }));
  app.post('/api/auth/login', limiter('login'), async (req, res) => {
    const session = await auth.login(validate(schemas.login, req.body));
    res.cookie(refreshCookieName(config), session.refresh, { ...cookieOptions, expires: session.expiresAt });
    res.json({ data: session.data });
  });
  app.post('/api/auth/refresh', refreshLimiter, async (req, res) => {
    try {
      const token = readCookie(req, refreshCookieName(config)); if (!token) throw unauthenticated();
      const session = await auth.refresh(token);
      res.cookie(refreshCookieName(config), session.refresh, { ...cookieOptions, expires: session.expiresAt });
      res.json({ data: session.data });
    } catch (error) { clearCookie(res); throw error; }
  });
  app.post('/api/auth/logout', async (req, res) => {
    await auth.logout(readCookie(req, refreshCookieName(config))); clearCookie(res); res.json({ data: { message: 'Signed out.' } });
  });
  const generic = { message: 'If the account is eligible, a message will be sent through the configured email adapter.' };
  app.post('/api/auth/forgot-password', limiter('forgot-password'), async (req, res) => {
    await auth.requestChallenge(validate(schemas.email, req.body).email, 'PASSWORD_RESET'); res.status(202).json({ data: generic });
  });
  app.post('/api/auth/resend-verification', limiter('resend-verification'), async (req, res) => {
    await auth.requestChallenge(validate(schemas.email, req.body).email, 'EMAIL_VERIFICATION'); res.status(202).json({ data: generic });
  });
  app.post('/api/auth/reset-password', limiter('reset-password'), async (req, res) => {
    const input = validate(schemas.reset, req.body); await auth.consumeChallenge(input.token, 'PASSWORD_RESET', input.newPassword);
    clearCookie(res); res.json({ data: { message: 'Password reset. Sign in again.' } });
  });
  app.post('/api/auth/verify-email', limiter('verify-email'), async (req, res) => {
    await auth.consumeChallenge(validate(schemas.verify, req.body).token, 'EMAIL_VERIFICATION'); res.json({ data: { message: 'Email verified.' } });
  });
  app.post('/api/auth/change-password', limiter('change-password'), protectedRoute, async (req, res) => {
    const input = validate(schemas.change, req.body); await auth.changePassword(req.auth!, input.currentPassword, input.newPassword);
    res.json({ data: { message: 'Password changed; other sessions revoked.' } });
  });
  const me: express.RequestHandler = async (req, res) => {
    const user = await db.user.findUniqueOrThrow({ where: { id: req.auth!.userId } }); res.json({ data: { user: publicUser(user) } });
  };
  app.get('/api/users/me', protectedRoute, me);
  app.get('/api/auth/me', protectedRoute, me); // V3 mapping compatibility alias.
  app.get('/api/admin/access', protectedRoute, requireAdmin(db), (_req, res) => res.json({ data: { allowed: true } }));
  app.use('/api', publicCoreRoutes(db, config));
  app.use('/api/extension', extensionRoutes(db, config, options.rateLimitStore));
  app.use('/api', coreRoutes(db, config));
  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Endpoint not found.')));
  const errors: ErrorRequestHandler = (error, req, res, _next) => {
    if (res.headersSent) return;
    const databaseCode = (error as { code?: string }).code;
    const err = error instanceof ApiError ? error : databaseCode?.startsWith('LIMIT_') ? new ApiError(413, 'UPLOAD_LIMIT', 'Upload exceeds the configured limits.') : databaseCode === 'P2002' ? new ApiError(409, 'DUPLICATE', 'This record already exists.')
      : databaseCode === 'P2025' ? new ApiError(404, 'NOT_FOUND', 'Record not found.')
      : databaseCode === 'P2003' ? new ApiError(409, 'REFERENCE_CONFLICT', 'This change conflicts with a retained reference.')
      : (error as { type?: string }).type === 'entity.too.large'
      ? new ApiError(413, 'BODY_TOO_LARGE', 'Request body is too large.')
      : (error as { type?: string }).type === 'entity.parse.failed' ? new ApiError(400, 'INVALID_JSON', 'Invalid JSON body.')
      : new ApiError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
    if (err.status === 500) logger({ event: 'internal_error', requestId: req.requestId,
      errorName: typeof error?.name === 'string' ? error.name.slice(0, 80) : undefined,
      errorCode: typeof databaseCode === 'string' && /^[A-Z0-9_]{1,40}$/.test(databaseCode) ? databaseCode : undefined,
      // Omit message/SQL/arguments/first stack line, which can contain credentials or personal data.
      errorFrames: typeof error?.stack === 'string' ? error.stack.split('\n').slice(1).filter((line: string) => /^\s+at [A-Za-z0-9_.$<> /:@()\-\d]+$/.test(line)).slice(0, 5) : undefined });
    res.status(err.status).json({ error: { code: err.code, message: err.message, requestId: req.requestId, ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}) } });
  };
  app.use(errors);
  return app;
}
