import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import type { Config } from '../config/env.ts';
import { unauthenticated } from './errors.ts';
export const opaqueToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');
export function issueAccess(config: Config, userId: string, sessionId: string) {
  return new SignJWT({ sid: sessionId }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setSubject(userId)
    .setIssuer(config.JWT_ISSUER).setAudience(config.JWT_AUDIENCE).setIssuedAt().setExpirationTime(`${config.ACCESS_TOKEN_TTL}s`)
    .sign(new TextEncoder().encode(config.JWT_SECRET));
}
export async function verifyAccess(config: Config, token: string) {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.JWT_SECRET), {
      algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, typ: 'JWT',
      requiredClaims: ['sub', 'sid', 'exp', 'iat'], maxTokenAge: `${config.ACCESS_TOKEN_TTL}s`,
    });
    return z.object({ sub: z.uuid(), sid: z.uuid() }).parse(payload);
  } catch { throw unauthenticated(); }
}
