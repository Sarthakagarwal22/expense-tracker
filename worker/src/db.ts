import { Pool, neon, type PoolClient } from '@neondatabase/serverless';
import type { WorkerBindings } from './types';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

/**
 * Execute a single parameterized SQL query over Neon's stateless HTTP driver.
 * Avoids WebSocket handshake overhead and shares no I/O state across requests.
 */
export async function query<T = Record<string, unknown>>(
  env: WorkerBindings,
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const sql = neon(env.DATABASE_URL, { fullResults: true });
  const res = (await sql.query(text, params)) as {
    rows?: T[];
    rowCount?: number | null;
  };
  const rows = Array.isArray(res.rows) ? res.rows : [];
  return {
    rows,
    rowCount: res.rowCount ?? rows.length,
  };
}

/**
 * Execute multiple SQL statements inside a single Postgres transaction using
 * a request-scoped Neon WebSocket Pool (never shared across requests).
 */
export async function withTransaction<T>(
  env: WorkerBindings,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    if (client) {
      client.release();
    }
    await pool.end().catch(() => {});
  }
}
