import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
});

export const db = drizzle(pool, { schema });

export type Database = typeof db;
export type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type DbOrTx = Database | DbTransaction;

export interface DbHealthStatus {
  connected: true;
  pgvector: boolean;
}

/** Verifies PostgreSQL connectivity and pgvector extension availability. */
export async function checkDbHealth(): Promise<DbHealthStatus> {
  const result = await db.execute<{ pgvector: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS pgvector`,
  );
  const pgvector = Boolean(result.rows[0]?.pgvector);
  return { connected: true, pgvector };
}

/** Closes the underlying PostgreSQL connection pool during shutdown. */
export async function closeDb(): Promise<void> {
  await pool.end();
}
