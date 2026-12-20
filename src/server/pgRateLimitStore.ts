import { eq, gt, and, lte, sql } from 'drizzle-orm';
import type { ClientRateLimitInfo, IncrementResponse, Options, Store } from 'express-rate-limit';
import { db } from '../db/index.ts';
import { rateLimits } from '../db/schema.ts';

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Shared PostgreSQL store for express-rate-limit.
 * Persists hit counters across restarts and shares them across multiple server instances
 * using atomic single-statement upserts (no extra Redis service needed).
 */
export class PgRateLimitStore implements Store {
  readonly prefix: string;
  readonly localKeys = false;
  private windowMs = 60 * 1000;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  private fullKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
    if (!this.cleanupTimer) {
      this.cleanupTimer = setInterval(() => {
        void this.purgeExpired();
      }, CLEANUP_INTERVAL_MS);
      if (typeof this.cleanupTimer.unref === 'function') {
        this.cleanupTimer.unref();
      }
    }
  }

  private async purgeExpired(): Promise<void> {
    try {
      await db.delete(rateLimits).where(lte(rateLimits.resetAt, new Date()));
    } catch (err) {
      console.error('Failed to purge expired rate limit rows:', err instanceof Error ? err.message : 'unknown');
    }
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const namespacedKey = this.fullKey(key);
    const rows = await db
      .select({ hits: rateLimits.hits, resetAt: rateLimits.resetAt })
      .from(rateLimits)
      .where(and(eq(rateLimits.key, namespacedKey), gt(rateLimits.resetAt, new Date())))
      .limit(1);
    if (rows.length === 0) return undefined;
    return {
      totalHits: Number(rows[0].hits),
      resetTime: new Date(rows[0].resetAt),
    };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const namespacedKey = this.fullKey(key);
    const windowMsText = String(this.windowMs);
    const result = await db.execute(sql`
      INSERT INTO rate_limits (key, hits, reset_at)
      VALUES (${namespacedKey}, 1, NOW() + (${windowMsText}::double precision * INTERVAL '1 millisecond'))
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE
          WHEN rate_limits.reset_at <= NOW() THEN 1
          ELSE rate_limits.hits + 1
        END,
        reset_at = CASE
          WHEN rate_limits.reset_at <= NOW() THEN NOW() + (${windowMsText}::double precision * INTERVAL '1 millisecond')
          ELSE rate_limits.reset_at
        END
      RETURNING hits, reset_at
    `);
    const row = result.rows[0] as { hits: number | string; reset_at: string | Date } | undefined;
    if (!row) {
      return {
        totalHits: 1,
        resetTime: new Date(Date.now() + this.windowMs),
      };
    }
    return {
      totalHits: Number(row.hits),
      resetTime: new Date(row.reset_at),
    };
  }

  async decrement(key: string): Promise<void> {
    const namespacedKey = this.fullKey(key);
    await db
      .update(rateLimits)
      .set({ hits: sql`GREATEST(0, ${rateLimits.hits} - 1)` })
      .where(eq(rateLimits.key, namespacedKey));
  }

  async resetKey(key: string): Promise<void> {
    const namespacedKey = this.fullKey(key);
    await db.delete(rateLimits).where(eq(rateLimits.key, namespacedKey));
  }

  shutdown(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}
