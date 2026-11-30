import { argon2id, argon2Verify } from 'hash-wasm';
import { randomBytes } from 'node:crypto';
// Same Argon2id PHC format and cost as the existing Node implementation.
// WASM also runs in Supabase's Deno runtime, without native Node addons.
export const hashPassword = (password: string) => argon2id({ password, salt: randomBytes(16), memorySize: 19456, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'encoded' });
export async function verifyPassword(hash: string, password: string) {
  if (!hash.startsWith('$argon2id$')) return false; // Legacy DEMO scrypt users have no known login password.
  try { return await argon2Verify({ hash, password }); } catch { return false; }
}
let dummy: Promise<string> | undefined;
export const dummyPasswordHash = () => dummy ??= hashPassword(randomBytes(32).toString('hex'));
