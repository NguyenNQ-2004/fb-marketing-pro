import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
// OWASP Argon2id baseline, with unique random salts managed by node-argon2.
export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export async function verifyPassword(hash: string, password: string) {
  if (!hash.startsWith('$argon2id$')) return false; // Legacy DEMO scrypt users have no known login password.
  try { return await argon2.verify(hash, password); } catch { return false; }
}
let dummy: Promise<string> | undefined;
export const dummyPasswordHash = () => dummy ??= hashPassword(randomBytes(32).toString('hex'));
