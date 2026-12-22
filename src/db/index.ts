import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_POOL_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
]);

function isTransientPoolError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && TRANSIENT_POOL_ERROR_CODES.has(code)) {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return /connection terminated unexpectedly|server closed the connection|socket hang up|econnreset|etimedout/i.test(
    message,
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    const useSsl = process.env['SQL_SSL'] === 'true';
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      maxUses: 7500,
      ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {}),
    });

    global._postgresPool.on('error', (err) => {
      const message = err instanceof Error ? err.message : 'Unknown SQL pool error';
      if (isTransientPoolError(err)) {
        // Cloud SQL/proxy closed an idle socket; pg.Pool automatically evicts it and reconnects on the next query.
        console.warn(`[SQL Pool] Idle client disconnected (${message}); pool will reconnect automatically.`);
        return;
      }
      console.error('[SQL Pool] Unexpected error on idle client:', message);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
