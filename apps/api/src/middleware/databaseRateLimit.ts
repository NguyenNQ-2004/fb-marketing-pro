import { createHash } from 'node:crypto';
import type { PrismaClient } from '@fb-marketing-pro/database';
import type { Store, Options } from 'express-rate-limit';

// Shared across Edge isolates; an unavailable database fails the request closed.
// Raw IPs are never persisted. Keep only the current window for each bucket.
export class DatabaseRateLimitStore implements Store {
  localKeys = false;
  prefix: string;
  private windowMs = 900000;
  constructor(private readonly db: PrismaClient, namespace: string) { this.prefix = `fb:${namespace}:`; }
  init(options: Options) { this.windowMs = options.windowMs; }
  private key(value: string) { return createHash('sha256').update(this.prefix + value).digest('hex'); }
  async increment(value: string) {
    const key = this.key(value), duration = this.windowMs;
    const rows = await this.db.$queryRaw<{ totalHits: number; resetTime: Date }[]>`
      INSERT INTO api_rate_limits (key, hits, expires_at)
      VALUES (${key}, 1, clock_timestamp() + ${duration} * interval '1 millisecond')
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN api_rate_limits.expires_at <= clock_timestamp() THEN 1 ELSE api_rate_limits.hits + 1 END,
        expires_at = CASE WHEN api_rate_limits.expires_at <= clock_timestamp()
          THEN clock_timestamp() + ${duration} * interval '1 millisecond' ELSE api_rate_limits.expires_at END
      RETURNING hits AS "totalHits", expires_at AS "resetTime"`;
    if (!rows[0]) throw new Error('Rate limiter unavailable');
    return rows[0];
  }
  async decrement(value: string) {
    const key = this.key(value);
    await this.db.$executeRaw`UPDATE api_rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = ${key}`;
  }
  async resetKey(value: string) {
    const key = this.key(value);
    await this.db.$executeRaw`DELETE FROM api_rate_limits WHERE key = ${key}`;
  }
}
