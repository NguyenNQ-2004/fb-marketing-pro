import type { RequestHandler } from 'express';
import type { PrismaClient } from '@fb-marketing-pro/database';
import type { Config } from '../config/env.ts';
import type { AuthContext } from '../modules/auth/service.ts';
import { verifyAccess } from '../lib/tokens.ts';
import { unauthenticated, ApiError } from '../lib/errors.ts';
import { audit } from '../modules/audit/audit.ts';
declare global { namespace Express { interface Request { auth?: AuthContext; requestId: string } } }

export function requireAuth(db: PrismaClient, config: Config): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header || !/^Bearer [^\s]{1,4096}$/.test(header)) throw unauthenticated();
    const token = await verifyAccess(config, header.slice(7));
    const session = await db.authSession.findUnique({ where: { id: token.sid }, include: { user: true } });
    if (!session || session.userId !== token.sub || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') throw unauthenticated();
    req.auth = { userId: token.sub, sessionId: token.sid, role: session.user.role };
    next();
  };
}
export function requireAdmin(db: PrismaClient): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth) throw unauthenticated();
    if (req.auth.role !== 'ADMIN') {
      await db.$transaction(tx => audit(tx, req.auth!.userId, 'AUTHORIZATION_DENIED'));
      throw new ApiError(403, 'FORBIDDEN', 'Administrator access is required.');
    }
    next();
  };
}
