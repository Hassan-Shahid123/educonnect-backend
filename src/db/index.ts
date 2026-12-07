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

/** Verifies connectivity to PostgreSQL. */
export async function checkDbConnection(): Promise<void> {
  await db.execute(sql`SELECT 1`);
}

/** Closes the underlying PostgreSQL connection pool during shutdown. */
export async function closeDb(): Promise<void> {
  await pool.end();
}
