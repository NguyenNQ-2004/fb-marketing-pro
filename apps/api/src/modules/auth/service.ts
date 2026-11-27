import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { PrismaClient, Prisma, AuthChallengePurpose } from '@fb-marketing-pro/database';
import type { Config } from '../../config/env.ts';
import { ApiError, unauthenticated } from '../../lib/errors.ts';
import { hashPassword, verifyPassword, dummyPasswordHash } from '../../lib/password.ts';
import { issueAccess, opaqueToken, tokenHash } from '../../lib/tokens.ts';
import { publicUser } from '../users/projection.ts';
import { audit } from '../audit/audit.ts';
import type { EmailService } from './email.ts';

export type AuthContext = { userId: string; sessionId: string; role: 'CUSTOMER' | 'ADMIN' };
const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
const invalidChallenge = () => new ApiError(400, 'INVALID_CHALLENGE', 'The challenge is invalid, expired or already used.');

export class AuthService {
  constructor(private readonly db: PrismaClient, private readonly config: Config, private readonly email: EmailService) {}

  private async lockUser(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
  }
  private async challenge(tx: Prisma.TransactionClient, userId: string, purpose: AuthChallengePurpose) {
    const token = opaqueToken();
    await tx.authChallenge.create({ data: { userId, purpose, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + this.config.CHALLENGE_TTL * 1000) } });
    return token;
  }
  private async deliver(to: string, purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET', token: string) {
    // Fragment avoids tokens in HTTP request/referrer logs; Phase 05 must explicitly exchange it.
    const route = purpose === 'PASSWORD_RESET' ? '/reset-password#token=' : '/login#verify=';
    try { await this.email.send({ to, purpose, url: `${this.config.APP_ORIGIN}${route}${encodeURIComponent(token)}` }); return true; }
    catch { process.stderr.write(JSON.stringify({ event: 'auth_email_delivery_failed' }) + '\n'); return false; }
  }

  async register(input: { displayName: string; email: string; password: string }) {
    const passwordHash = await hashPassword(input.password);
    try {
      const result = await this.db.$transaction(async tx => {
        const user = await tx.user.create({ data: { displayName: input.displayName, email: input.email, passwordHash, role: 'CUSTOMER' } });
        await tx.post.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ userId: user.id, slotNumber: i + 1, status: 'DRAFT' as const })) });
        const token = this.config.EMAIL_PROVIDER === 'unconfigured' ? null : await this.challenge(tx, user.id, 'EMAIL_VERIFICATION');
        await audit(tx, user.id, 'REGISTERED');
        return { user, token };
      });
      const delivered = result.token ? await this.deliver(result.user.email, 'EMAIL_VERIFICATION', result.token) : false;
      return { user: publicUser(result.user), message: delivered
        ? 'Account created. Check your configured mailbox to verify your email.'
        : 'Tài khoản đã được tạo. Bạn có thể đăng nhập; dịch vụ xác minh email hiện chưa khả dụng.' };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ApiError(409, 'EMAIL_IN_USE', 'This email cannot be registered.');
      throw error;
    }
  }

  async login(input: { email: string; password: string; rememberMe?: boolean }) {
    const user = await this.db.user.findUnique({ where: { email: input.email } });
    const valid = await verifyPassword(user?.passwordHash ?? await dummyPasswordHash(), input.password);
    if (!user || !valid || user.status !== 'ACTIVE') {
      if (user) await this.db.$transaction(tx => audit(tx, user.id, 'LOGIN_FAILED'));
      throw invalidCredentials();
    }
    const refresh = opaqueToken(), sessionId = randomUUID();
    const result = await this.db.$transaction(async tx => {
      await this.lockUser(tx, user.id);
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (current.status !== 'ACTIVE' || current.passwordHash !== user.passwordHash) throw invalidCredentials();
      const expiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL * 1000);
      await tx.authSession.create({ data: { id: sessionId, userId: user.id, familyId: sessionId, refreshTokenHash: tokenHash(refresh), expiresAt } });
      const updated = await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      await audit(tx, user.id, 'LOGIN_SUCCEEDED', sessionId);
      return { user: updated, expiresAt };
    });
    return { data: { user: publicUser(result.user), accessToken: await issueAccess(this.config, user.id, sessionId), expiresIn: this.config.ACCESS_TOKEN_TTL }, refresh, expiresAt: result.expiresAt };
  }

  async refresh(token: string) {
    const found = await this.db.authSession.findUnique({ where: { refreshTokenHash: tokenHash(token) } });
    if (!found) throw unauthenticated();
    const refresh = opaqueToken(), id = randomUUID();
    const result = await this.db.$transaction(async tx => {
      await this.lockUser(tx, found.userId);
      const session = await tx.authSession.findUniqueOrThrow({ where: { id: found.id }, include: { user: true } });
      if (session.revokedAt) {
        await tx.authSession.updateMany({ where: { userId: session.userId, familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
        await audit(tx, session.userId, 'REFRESH_REPLAY_DETECTED', session.id);
        // Commit replay revocations; do not throw inside transaction and roll them back.
        return null;
      }
      if (session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') return null;
      const claimed = await tx.authSession.updateMany({ where: { id: session.id, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
      if (claimed.count !== 1) return null;
      await tx.authSession.create({ data: { id, userId: session.userId, familyId: session.familyId, refreshTokenHash: tokenHash(refresh), expiresAt: session.expiresAt } });
      await audit(tx, session.userId, 'SESSION_ROTATED', session.id);
      return { user: session.user, expiresAt: session.expiresAt };
    });
    if (!result) throw unauthenticated();
    return { data: { user: publicUser(result.user), accessToken: await issueAccess(this.config, result.user.id, id), expiresIn: this.config.ACCESS_TOKEN_TTL }, refresh, expiresAt: result.expiresAt };
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const found = await this.db.authSession.findUnique({ where: { refreshTokenHash: tokenHash(token) } });
    if (!found) return;
    await this.db.$transaction(async tx => {
      await this.lockUser(tx, found.userId);
      // An old cookie can safely revoke only its own device family, never another login.
      await tx.authSession.updateMany({ where: { userId: found.userId, familyId: found.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, found.userId, 'LOGOUT', found.id);
      await audit(tx, found.userId, 'SESSION_REVOKED', found.id);
    });
  }

  async requestChallenge(email: string, purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET') {
    if (this.config.EMAIL_PROVIDER === 'unconfigured') throw new ApiError(503, 'CONFIGURATION_REQUIRED', 'Xác minh email và quên mật khẩu chưa được cấu hình.');
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE' || purpose === 'EMAIL_VERIFICATION' && user.emailVerifiedAt) return;
    const token = await this.db.$transaction(async tx => {
      await this.lockUser(tx, user.id);
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (current.status !== 'ACTIVE' || purpose === 'EMAIL_VERIFICATION' && current.emailVerifiedAt) return null;
      await tx.authChallenge.updateMany({ where: { userId: user.id, purpose, usedAt: null }, data: { usedAt: new Date() } });
      return this.challenge(tx, user.id, purpose);
    });
    if (token) await this.deliver(user.email, purpose, token);
  }

  async consumeChallenge(token: string, purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET', newPassword?: string) {
    if (this.config.EMAIL_PROVIDER === 'unconfigured') throw new ApiError(503, 'CONFIGURATION_REQUIRED', 'Xác minh email và quên mật khẩu chưa được cấu hình.');
    const found = await this.db.authChallenge.findUnique({ where: { tokenHash: tokenHash(token) } });
    if (!found || found.purpose !== purpose) throw invalidChallenge();
    const passwordHash = newPassword ? await hashPassword(newPassword) : undefined;
    await this.db.$transaction(async tx => {
      await this.lockUser(tx, found.userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: found.userId } });
      if (user.status !== 'ACTIVE') throw invalidChallenge();
      const used = await tx.authChallenge.updateMany({ where: { id: found.id, purpose, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      if (used.count !== 1) throw invalidChallenge();
      if (purpose === 'PASSWORD_RESET') {
        if (!passwordHash) throw invalidChallenge();
        await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
        await tx.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.authChallenge.updateMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null }, data: { usedAt: new Date() } });
        await audit(tx, user.id, 'PASSWORD_RESET'); await audit(tx, user.id, 'SESSIONS_REVOKED');
      } else {
        await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
        await audit(tx, user.id, 'EMAIL_VERIFIED');
      }
    });
  }

  async changePassword(context: AuthContext, currentPassword: string, newPassword: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: context.userId } });
    if (!await verifyPassword(user.passwordHash, currentPassword)) throw invalidCredentials();
    const passwordHash = await hashPassword(newPassword);
    await this.db.$transaction(async tx => {
      await this.lockUser(tx, user.id);
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      const session = await tx.authSession.findUnique({ where: { id: context.sessionId } });
      if (current.status !== 'ACTIVE' || current.passwordHash !== user.passwordHash || !session || session.userId !== user.id || session.revokedAt || session.expiresAt <= new Date()) throw unauthenticated();
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.authSession.updateMany({ where: { userId: user.id, id: { not: context.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.authChallenge.updateMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null }, data: { usedAt: new Date() } });
      await audit(tx, user.id, 'PASSWORD_CHANGED'); await audit(tx, user.id, 'OTHER_SESSIONS_REVOKED');
    });
  }
}
